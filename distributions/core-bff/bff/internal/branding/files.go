package branding

import (
	"bytes"
	"fmt"
	"path"
	"strings"
)

// MaxFileBytes sets an upper bound on how big any one branding asset can grow.
const MaxFileBytes = 128 * 1024

// Slot names one place a branding file is stored. ConfigMap keys pair the slot Base with a value from
// Extensions—logo-light.png illustrates the usual shape.
type Slot struct {
	// FormName is what the settings API and Branding page call this slot.
	FormName   string
	Base       string
	Extensions []string
}

// Slots enumerates the six file positions in contract order; checks run in that same sequence.
// SVG slot support is still pending: until the SVG checker lands, .svg keys are treated as unrecognized.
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

// SlotByFormName finds the slot whose settings API name is name.
func SlotByFormName(name string) (Slot, bool) {
	for _, s := range Slots {
		if s.FormName == name {
			return s, true
		}
	}
	return Slot{}, false
}

// SlotForKey resolves which slot a ConfigMap key belongs to.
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

// Key builds the ConfigMap key for this slot when the uploaded file uses extension ext (".png", ".ico").
func (s Slot) Key(ext string) string { return s.Base + ext }

// ExtensionFor yields the lower-cased suffix from fileName when the slot allows that extension.
func (s Slot) ExtensionFor(fileName string) (string, bool) {
	ext := strings.ToLower(path.Ext(fileName))
	for _, allowed := range s.Extensions {
		if ext == allowed {
			return ext, true
		}
	}
	return "", false
}

// ContentTypeFor looks up the Content-Type for a branding file from the extension in name.
func ContentTypeFor(name string) (string, bool) {
	ct, ok := contentTypes[strings.ToLower(path.Ext(name))]
	return ct, ok
}

var (
	pngSignature = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
	icoHeader    = []byte{0, 0, 1, 0}
)

// fileProblem gives the validation failure for bytes tagged with ext, or "" when they are acceptable.
// Strings intended for users never include the file name.
func fileProblem(ext string, data []byte) string {
	if len(data) == 0 || len(data) > MaxFileBytes {
		return fmt.Sprintf("the file must be 1 to %d bytes (%d KiB)", MaxFileBytes, MaxFileBytes/1024)
	}
	// Each extension declared in Slots must have a matching case. TestEveryAllowedTypeHasAContentCheck trips if a
	// slot adds an extension without updating this switch.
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
