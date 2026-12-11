package branding

import (
	"bytes"
	"fmt"
	"path"
	"strings"
)

// MaxFileBytes caps how large an individual branding asset may be.
const MaxFileBytes = 128 * 1024

// Slot marks where one branding file lives. ConfigMap keys are built from the slot Base and a
// member of Extensions—logo-light.png is a typical pattern.
type Slot struct {
	// FormName is how this slot is labeled in the settings API and on the Branding page.
	FormName   string
	Base       string
	Extensions []string
}

// Slots holds all six branding file positions in the same sequence as the Branding page.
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

// SlotByFormName looks up the slot whose settings API name matches name.
func SlotByFormName(name string) (Slot, bool) {
	for _, s := range Slots {
		if s.FormName == name {
			return s, true
		}
	}
	return Slot{}, false
}

// SlotForKey determines which slot owns a ConfigMap key.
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

// Key forms the ConfigMap key for this slot when the file uses extension ext (".png", ".ico").
func (s Slot) Key(ext string) string { return s.Base + ext }

// ExtensionFor reports the lower-cased extension from fileName when the slot permits that suffix.
func (s Slot) ExtensionFor(fileName string) (string, bool) {
	ext := strings.ToLower(path.Ext(fileName))
	for _, allowed := range s.Extensions {
		if ext == allowed {
			return ext, true
		}
	}
	return "", false
}

// ContentTypeFor derives the Content-Type for a branding file based on the extension in name.
func ContentTypeFor(name string) (string, bool) {
	ct, ok := contentTypes[strings.ToLower(path.Ext(name))]
	return ct, ok
}

var (
	pngSignature = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
	icoHeader    = []byte{0, 0, 1, 0}
)

// fileProblem describes why bytes labeled with ext are invalid, or "" when they pass validation.
// User-facing strings deliberately exclude the file name.
func fileProblem(ext string, data []byte) string {
	if len(data) == 0 || len(data) > MaxFileBytes {
		return fmt.Sprintf("the file must be 1 to %d bytes (128 KiB)", MaxFileBytes)
	}
	switch ext {
	case ".png":
		if !bytes.HasPrefix(data, pngSignature) {
			return "the file is not a PNG image"
		}
	case ".ico":
		if !bytes.HasPrefix(data, icoHeader) {
			return "the file is not an ICO icon"
		}
	default:
		// Unhandled extensions are rejected; wiring a new suffix into a slot requires a matching case.
		return "the file type is not allowed"
	}
	return ""
}
