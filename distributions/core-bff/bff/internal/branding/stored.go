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

// Stored represents branding that made it through ParseStored. Name-related and About fields hold
// normalized values matching what a successful persist operation would place in storage.
type Stored struct {
	ProductName string
	// An empty PortalName causes the UI to fall back to ProductName instead of a distinct portal label.
	PortalName string
	AboutText  string
	// Each slot accepts a single file; FormName identifies how slots are looked up.
	files map[string]storedFile
}

type storedFile struct {
	key  string
	data []byte
}

// ParseStored reads string entries and binaryData from a brand ConfigMap and returns Stored.
// Nil or entirely empty maps imply no brand: (nil, nil). The first validation error invalidates the entire brand.
// Validation runs in this sequence: unrecognized keys, text keys present in binaryData, multiple files in one slot,
// product name, portal name, About text, then per-slot file constraints.
//
// Messages identify the failing field or slot where that helps (not for unknown-key cases) and omit
// stored content from the text. Key names appear only on the duplicate-file path, and only for the colliding slot keys.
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

// slotFiles gathers at most one file per slot and errors when multiple keys map to the same slot. Payload may
// live in binaryData or as string values under data.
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

// Asset is a single branding file the client loads from <publicPath>branding/<Name>?v=<Hash>.
type Asset struct {
	// Public names are logo-light, logo-dark, or favicon with the extension taken from the stored key; portal
	// branding reuses those same served names under the portal public path.
	Name        string
	ContentType string
	// Hash uses the first 16 hex digits of SHA-256(Data); the ?v= query lets caches drop stale content.
	Hash string
	Data []byte
}

// Brand is branding materialized for one UI surface; nil means fall back to built-in defaults.
type Brand struct {
	Name string
	// About appears on the dashboard only, not in the portal UI.
	AboutText string
	LogoLight *Asset
	LogoDark  *Asset
	Favicon   *Asset

	ui UI
}

// For projects a Stored value into a Brand for the given ui, or nil when s is nil or ui is UINone.
//
// The dashboard surface receives product name, About, and dashboard slots. The portal picks portal name when
// configured, otherwise product name; portal logo pair when any portal logo is present, otherwise dashboard logos;
// portal favicon when present, otherwise dashboard favicon. Either surface may use one stored file for both light and dark.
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

// Assets returns the distinct files the brand serves; a logo stored once and bound to both themes is listed once.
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

// FindByName locates the asset whose public Name equals the argument, or nil if no match.
func (b *Brand) FindByName(name string) *Asset {
	for _, a := range b.Assets() {
		if a.Name == name {
			return a
		}
	}
	return nil
}
