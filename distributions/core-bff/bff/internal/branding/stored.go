package branding

import (
	"bytes"
	"cmp"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"path"
	"slices"
	"strings"
)

// Stored is branding that survives ParseStored successfully. Fields for names and About carry values
// already normalized to what storage would contain after a successful write.
type Stored struct {
	// Every value is optional. When ProductName is blank, the dashboard keeps its own name.
	ProductName string
	// When PortalName is blank, the portal uses ProductName, and its own name when that is blank too.
	PortalName string
	AboutText  string
	// Slots allow one file each; FormName is how each slot is resolved.
	files map[string]storedFile
}

type storedFile struct {
	key       string
	data      []byte
	underData bool
}

// ParseStored consumes string data and binaryData from a brand ConfigMap and produces Stored.
// No value is required: a blank text counts as not set. Maps with no text set and no file, missing or empty maps
// included, mean no brand: (nil, nil). Any validation failure rejects the whole brand.
// Checks run in order: stray keys, text keys wrongly placed in binaryData, more than one file per slot,
// binary files under data, product name, portal name, About text, then file rules per slot.
//
// Errors name the field or slot when useful (not for unknown keys) and never echo stored values.
// Key strings show up only on duplicate-file errors, and only for the keys that conflict within a slot.
func ParseStored(data map[string]string, binaryData map[string][]byte) (*Stored, error) {
	if len(data) == 0 && len(binaryData) == 0 {
		return nil, nil
	}
	if n := countUnknownKeys(data, binaryData); n > 0 {
		return nil, fmt.Errorf("the ConfigMap has %d key(s) that are not brand settings", n)
	}
	for _, key := range textKeys {
		if _, ok := binaryData[key]; ok {
			return nil, fmt.Errorf("%s: must be under data, not binaryData", key)
		}
	}
	files, err := slotFiles(data, binaryData)
	if err != nil {
		return nil, err
	}
	for _, slot := range slots {
		if f, ok := files[slot.FormName]; ok && f.underData && !textFileTypes[path.Ext(f.key)] {
			return nil, fmt.Errorf("%s: must be under binaryData, not data", slot.FormName)
		}
	}

	s := &Stored{files: files}
	if s.ProductName, err = checkName(data[KeyProductName]); err != nil {
		return nil, fmt.Errorf("%s: %w", KeyProductName, err)
	}
	if s.PortalName, err = checkName(data[KeyPortalName]); err != nil {
		return nil, fmt.Errorf("%s: %w", KeyPortalName, err)
	}
	if s.AboutText, err = checkAboutText(data[KeyAboutText]); err != nil {
		return nil, fmt.Errorf("%s: %w", KeyAboutText, err)
	}
	if s.ProductName == "" && s.PortalName == "" && s.AboutText == "" && len(files) == 0 {
		return nil, nil
	}
	for _, slot := range slots {
		f, ok := files[slot.FormName]
		if !ok {
			continue
		}
		if problem := fileProblem(path.Ext(f.key), f.data); problem != "" {
			return nil, fmt.Errorf("%s: %s; upload another file or remove it", slot.FormName, problem)
		}
	}
	return s, nil
}

func countUnknownKeys(data map[string]string, binaryData map[string][]byte) int {
	known := func(key string) bool {
		_, isSlot := SlotForKey(key)
		return isSlot || slices.Contains(textKeys, key)
	}
	unknown := map[string]bool{}
	for key := range data {
		if !known(key) {
			unknown[key] = true
		}
	}
	for key := range binaryData {
		if !known(key) {
			unknown[key] = true
		}
	}
	return len(unknown)
}

// slotFiles collects zero or one file per slot and fails if several keys target the same slot. Bytes may
// sit in binaryData or as strings in data.
func slotFiles(data map[string]string, binaryData map[string][]byte) (map[string]storedFile, error) {
	files := map[string]storedFile{}
	for _, slot := range slots {
		var found []storedFile
		for _, ext := range slot.extensions {
			key := slot.Key(ext)
			if b, ok := binaryData[key]; ok {
				found = append(found, storedFile{key: key, data: bytes.Clone(b)})
			}
			if d, ok := data[key]; ok {
				found = append(found, storedFile{key: key, data: []byte(d), underData: true})
			}
		}
		switch len(found) {
		case 0:
		case 1:
			files[slot.FormName] = found[0]
		default:
			return nil, fmt.Errorf("%s: there are two files, %q and %q; keep one", slot.FormName, found[0].key, found[1].key)
		}
	}
	return files, nil
}

// Asset is one branding file fetched at <publicPath>branding/<Name>?v=<Hash>.
type Asset struct {
	// Served filenames are logo-light, logo-dark, or favicon plus the extension from the stored key; portal
	// surfaces expose the same names under the portal public path.
	Name        string
	ContentType string
	// Hash is the leading 16 hex characters of SHA-256(Data); caches invalidate via the ?v= query parameter.
	Hash string
	Data []byte
}

// Brand holds branding ready for a given UI; nil tells callers to use built-in defaults.
type Brand struct {
	// Name is "" when the brand sets no name for this UI; the UI then keeps its own name and page title.
	Name string
	// About is shown on the dashboard surface only, not in portal chrome.
	AboutText string
	LogoLight *Asset
	LogoDark  *Asset
	Favicon   *Asset

	ui UI
}

// For maps Stored into a Brand for ui, or returns nil when s is nil or ui is UINone. A brand that sets values
// only for the other UI gives a Brand with nothing in it, not nil: a brand is stored.
//
// Dashboard gets product name, About, and dashboard asset slots. Portal uses portal name when set, else product name;
// portal logo pair when any portal logo exists, else dashboard logos; portal favicon when set, else dashboard favicon.
// Light and dark on either surface can share a single stored file.
func (s *Stored) For(ui UI) *Brand {
	if s == nil {
		return nil
	}
	b := &Brand{ui: ui}
	light, dark, favicon := slotLogoLight, slotLogoDark, slotFavicon
	switch ui {
	case UIDashboard:
		b.Name, b.AboutText = s.ProductName, s.AboutText
	case UIPortal:
		b.Name = cmp.Or(s.PortalName, s.ProductName)
		if s.has(slotPortalLogoLight) || s.has(slotPortalLogoDark) {
			light, dark = slotPortalLogoLight, slotPortalLogoDark
		}
		if s.has(slotPortalFavicon) {
			favicon = slotPortalFavicon
		}
	default:
		return nil
	}
	b.LogoLight = s.asset(servedLogoLight, light)
	b.LogoDark = s.asset(servedLogoDark, dark)
	b.Favicon = s.asset(servedFavicon, favicon)
	if b.LogoDark == nil {
		b.LogoDark = b.LogoLight
	}
	if b.LogoLight == nil {
		b.LogoLight = b.LogoDark
	}
	return b
}

// A brand file is served under one of these names plus the extension of the stored file
// (/branding/logo-light.png), on either UI, whichever slot the file comes from.
const (
	servedLogoLight = "logo-light"
	servedLogoDark  = "logo-dark"
	servedFavicon   = "favicon"
)

// servedFrom lists, for each served name, the slots For can serve under it.
var servedFrom = map[string][]string{
	servedLogoLight: {slotLogoLight, slotPortalLogoLight},
	servedLogoDark:  {slotLogoDark, slotPortalLogoDark},
	servedFavicon:   {slotFavicon, slotPortalFavicon},
}

// IsServedName reports whether a brand file can be served under name: a served name plus an
// extension that one of the slots served under it accepts, matched exactly. A storage key of a
// portal slot, such as portal-favicon.png, is not a served name.
func IsServedName(name string) bool {
	ext := path.Ext(name)
	for _, form := range servedFrom[strings.TrimSuffix(name, ext)] {
		if slot, ok := SlotByFormName(form); ok && slices.Contains(slot.extensions, ext) {
			return true
		}
	}
	return false
}

func (s *Stored) has(slot string) bool {
	_, ok := s.files[slot]
	return ok
}

func (s *Stored) asset(name, slot string) *Asset {
	f, ok := s.files[slot]
	if !ok {
		return nil
	}
	ext := path.Ext(f.key)
	sum := sha256.Sum256(f.data)
	return &Asset{Name: name + ext, ContentType: contentTypes[ext], Hash: hex.EncodeToString(sum[:])[:16], Data: bytes.Clone(f.data)}
}

// Assets enumerates unique files the brand exposes; one logo file reused for both themes appears once.
func (b *Brand) Assets() []*Asset {
	if b == nil {
		return nil
	}
	var out []*Asset
	for _, a := range []*Asset{b.LogoLight, b.LogoDark, b.Favicon} {
		if a != nil && !slices.Contains(out, a) {
			out = append(out, a)
		}
	}
	return out
}

// FindByName returns the asset whose public Name matches name, or nil when none does.
func (b *Brand) FindByName(name string) *Asset {
	for _, a := range b.Assets() {
		if a.Name == name {
			return a
		}
	}
	return nil
}
