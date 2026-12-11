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

// Stored is branding that survived ParseStored. Fields tied to names and About carry the
// normalized values that a successful save would write to storage.
type Stored struct {
	ProductName string
	// When PortalName is empty, the UI shows ProductName rather than a separate portal title.
	PortalName string
	AboutText  string
	// A slot holds at most one file; FormName is how slots are resolved.
	files map[string]storedFile
}

type storedFile struct {
	key  string
	data []byte
}

// ParseStored consumes string data and binaryData from a brand ConfigMap and produces Stored.
// Missing both maps means no brand: (nil, nil). Any single validation failure rejects the whole brand.
// Order of checks: unknown keys, text keys found in binaryData, more than one file per slot, product name,
// portal name, About text, then file rules per slot.
//
// Error text names the offending field or slot when useful (skipped for unknown-keys) and never echoes
// stored values. Only the duplicate-file path cites keys, and then only the slot keys involved.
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

// slotFiles collects up to one file per slot and fails if several keys target the same slot. Bytes
// can sit in binaryData or as strings in data.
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

// Asset is one branding file fetched by the client at <publicPath>branding/<Name>?v=<Hash>.
type Asset struct {
	// Clients see logo-light, logo-dark, or favicon plus the extension from the stored key; portal
	// branding uses the same served names on the portal public path.
	Name        string
	ContentType string
	// Hash is the leading 16 hex chars of SHA-256(Data); ?v= lets caches invalidate when content changes.
	Hash string
	Data []byte
}

// Brand is resolved branding for one UI surface; nil selects built-in defaults.
type Brand struct {
	Name string
	// Dashboard shows About; the portal UI does not.
	AboutText string
	LogoLight *Asset
	LogoDark  *Asset
	Favicon   *Asset

	ui UI
}

// For projects Stored into a Brand for ui, or nil if brand is nil or ui is UINone.
//
// Dashboard gets product name, About, and dashboard slots. Portal uses portal name when set,
// else product name; portal logo pair when either portal logo exists, else dashboard logos; portal
// favicon when set, else dashboard favicon. Light and dark may share one physical file on either surface.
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

// Assets lists unique files the brand exposes; one stored logo wired to both light and dark appears once.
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

// FindByName returns the asset whose public Name matches, or nil when none does.
func (b *Brand) FindByName(name string) *Asset {
	for _, a := range b.Assets() {
		if a.Name == name {
			return a
		}
	}
	return nil
}
