package branding

import (
	"cmp"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"path"
	"slices"
)

// Stored represents a brand that passed ParseStored. Name fields and About text hold
// normalised values—the same form a save persists.
type Stored struct {
	ProductName string
	// PortalName stays empty when the portal displays ProductName instead.
	PortalName string
	AboutText  string
	// files maps each slot to at most one file, keyed by FormName.
	files map[string]storedFile
}

type storedFile struct {
	key  string
	data []byte
}

// ParseStored validates a brand ConfigMap's data and binaryData and builds the brand. Empty
// maps mean no brand: (nil, nil). One failed rule rejects the entire brand. Validation order:
// unknown keys, text keys present in binaryData, duplicate files per slot, product name,
// portal name, About text, then each file following slot order.
//
// Errors name the offending field or slot first and omit echoed stored values.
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

	s := &Stored{files: files}
	if s.ProductName, err = checkName(data[KeyProductName]); err != nil {
		return nil, fmt.Errorf("%s: %w", KeyProductName, err)
	}
	if raw, ok := data[KeyPortalName]; ok {
		if s.PortalName, err = checkName(raw); err != nil && !errors.Is(err, errNameEmpty) {
			return nil, fmt.Errorf("%s: %w", KeyPortalName, err)
		}
	}
	if s.AboutText, err = checkAboutText(data[KeyAboutText]); err != nil {
		return nil, fmt.Errorf("%s: %w", KeyAboutText, err)
	}
	for _, slot := range Slots {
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

// slotFiles groups files by slot and errors when a slot has multiple files. Payload may live in
// binaryData or, as a string, in data.
func slotFiles(data map[string]string, binaryData map[string][]byte) (map[string]storedFile, error) {
	files := map[string]storedFile{}
	for _, slot := range Slots {
		var found []storedFile
		for _, ext := range slot.Extensions {
			key := slot.Key(ext)
			if b, ok := binaryData[key]; ok {
				found = append(found, storedFile{key: key, data: b})
			}
			if d, ok := data[key]; ok {
				found = append(found, storedFile{key: key, data: []byte(d)})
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

// Asset is a single brand file as delivered to the UI at <publicPath>branding/<Name>?v=<Hash>.
type Asset struct {
	// Name is how the file is exposed: logo-light, logo-dark, or favicon with the saved extension.
	// Portal assets reuse those same served names.
	Name        string
	ContentType string
	// Hash takes the leading 16 hex digits of SHA-256(Data) so cache-busting URLs track file changes.
	Hash string
	Data []byte
}

// Brand is the presentation one UI renders; nil means fall back to that UI's defaults.
type Brand struct {
	Name string
	// AboutText applies on the dashboard; the portal UI has no About surface.
	AboutText string
	LogoLight *Asset
	LogoDark  *Asset
	Favicon   *Asset

	ui UI
}

// For maps this stored brand onto ui, or returns nil when brand is nil or ui is UINone.
//
// Dashboard: product name, About copy, and dashboard asset slots. Portal: portal name when set,
// otherwise product name; portal logo pair when any portal logo exists, otherwise dashboard logos;
// portal favicon when present, otherwise the dashboard favicon. Either UI may reuse one logo
// asset across both light and dark themes.
func (s *Stored) For(ui UI) *Brand {
	if s == nil {
		return nil
	}
	b := &Brand{ui: ui}
	light, dark, favicon := "logoLight", "logoDark", "favicon"
	switch ui {
	case UIDashboard:
		b.Name, b.AboutText = s.ProductName, s.AboutText
	case UIPortal:
		b.Name = cmp.Or(s.PortalName, s.ProductName)
		if s.has("portalLogoLight") || s.has("portalLogoDark") {
			light, dark = "portalLogoLight", "portalLogoDark"
		}
		if s.has("portalFavicon") {
			favicon = "portalFavicon"
		}
	default:
		return nil
	}
	b.LogoLight = s.asset("logo-light", light)
	b.LogoDark = s.asset("logo-dark", dark)
	b.Favicon = s.asset("favicon", favicon)
	if b.LogoDark == nil {
		b.LogoDark = b.LogoLight
	}
	if b.LogoLight == nil {
		b.LogoLight = b.LogoDark
	}
	return b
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
	return &Asset{Name: name + ext, ContentType: contentTypes[ext], Hash: hex.EncodeToString(sum[:])[:16], Data: f.data}
}

// Assets returns each distinct file the brand exposes; a logo shared by both themes appears once.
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

// FindByName looks up an asset by its served Name, or nil if none matches.
func (b *Brand) FindByName(name string) *Asset {
	for _, a := range b.Assets() {
		if a.Name == name {
			return a
		}
	}
	return nil
}
