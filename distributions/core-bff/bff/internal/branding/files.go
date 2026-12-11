package branding

import (
	"bytes"
	"fmt"
	"path"
	"strings"
)

// MaxFileBytes limits how large an individual branding asset may be.
const MaxFileBytes = 128 * 1024

// Slot identifies a storage location for a branding file. A ConfigMap key joins the slot's Base field with an entry from
// Extensions; logo-light.png is a typical example.
type Slot struct {
	// FormName is the label the settings API and Branding page use for this slot.
	FormName   string
	Base       string
	Extensions []string
}

// Slots lists all six file slots in the order required by the contract, and validation follows that order.
// SVG is not wired yet: without an SVG checker, keys ending in .svg count as unknown.
var Slots = []Slot{
	{FormName: "logoLight", Base: "logo-light", Extensions: []string{".png"}},
	{FormName: "logoDark", Base: "logo-dark", Extensions: []string{".png"}},
	{FormName: "favicon", Base: "favicon", Extensions: []string{".png", ".ico"}},
	{FormName: "portalLogoLight", Base: "portal-logo-light", Extensions: []string{".png"}},
	{FormName: "portalLogoDark", Base: "portal-logo-dark", Extensions: []string{".png"}},
	{FormName: "portalFavicon", Base: "portal-favicon", Extensions: []string{".png", ".ico"}},
}

var contentTypes = map[string]string{
	".png": "image/png",
	".ico": "image/x-icon",
}

// SlotByFormName returns the slot that matches the given settings API name.
func SlotByFormName(name string) (Slot, bool) {
	for _, s := range Slots {
		if s.FormName == name {
			return s, true
		}
	}
	return Slot{}, false
}

// SlotForKey maps a ConfigMap key back to its slot.
func SlotForKey(key string) (Slot, bool) {
	for _, s := range Slots {
		for _, ext := range s.Extensions {
			if key == s.Key(ext) {
				return s, true
			}
		}
	}
	return Slot{}, false
}

// Key returns the ConfigMap key for this slot given a file extension ext (".png", ".ico").
func (s Slot) Key(ext string) string { return s.Base + ext }

// ExtensionFor returns a lower-cased suffix from fileName only when that suffix is permitted for the slot.
func (s Slot) ExtensionFor(fileName string) (string, bool) {
	ext := strings.ToLower(path.Ext(fileName))
	for _, allowed := range s.Extensions {
		if ext == allowed {
			return ext, true
		}
	}
	return "", false
}

// ContentTypeFor returns the Content-Type for a branding file based on the extension in name.
func ContentTypeFor(name string) (string, bool) {
	ct, ok := contentTypes[strings.ToLower(path.Ext(name))]
	return ct, ok
}

var (
	pngSignature = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
	icoHeader    = []byte{0, 0, 1, 0}
)

// fileProblem reports why data with extension ext failed validation, or "" if validation passed.
// User-visible messages omit the file name.
func fileProblem(ext string, data []byte) string {
	if len(data) == 0 || len(data) > MaxFileBytes {
		return fmt.Sprintf("the file must be 1 to %d bytes (%d KiB)", MaxFileBytes, MaxFileBytes/1024)
	}
	// Every extension listed in Slots needs a corresponding branch here. TestEveryAllowedTypeHasAContentCheck fails when
	// a slot gains an extension but this switch is left unchanged.
	switch ext {
	case ".png":
		if !bytes.HasPrefix(data, pngSignature) {
			return "the file is not a PNG image"
		}
	case ".ico":
		if !bytes.HasPrefix(data, icoHeader) {
			return "the file is not an ICO icon"
		}
	}
	return ""
}
