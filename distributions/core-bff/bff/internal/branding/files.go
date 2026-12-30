package branding

import (
	"bytes"
	"fmt"
	"path"
	"slices"
	"strings"
)

// MaxFileBytes sets an upper bound on the size of any one branding asset.
const MaxFileBytes = 128 * 1024

// Slot names where a branding file is stored. ConfigMap keys are built from the slot Base plus an allowed extension;
// logo-light.png illustrates the pattern. Slots are values—mutating a clone leaves the canonical definitions untouched.
type Slot struct {
	// FormName is what the settings API and Branding UI call this slot.
	FormName   string
	Base       string
	extensions []string
}

// FormName of each file slot.
const (
	slotLogoLight       = "logoLight"
	slotLogoDark        = "logoDark"
	slotFavicon         = "favicon"
	slotPortalLogoLight = "portalLogoLight"
	slotPortalLogoDark  = "portalLogoDark"
	slotPortalFavicon   = "portalFavicon"
)

// slots holds the six file slots in contract order; validation walks them in the same sequence.
var slots = []Slot{
	{FormName: slotLogoLight, Base: "logo-light", extensions: []string{".svg", ".png"}},
	{FormName: slotLogoDark, Base: "logo-dark", extensions: []string{".svg", ".png"}},
	{FormName: slotFavicon, Base: "favicon", extensions: []string{".svg", ".png", ".ico"}},
	{FormName: slotPortalLogoLight, Base: "portal-logo-light", extensions: []string{".svg", ".png"}},
	{FormName: slotPortalLogoDark, Base: "portal-logo-dark", extensions: []string{".svg", ".png"}},
	{FormName: slotPortalFavicon, Base: "portal-favicon", extensions: []string{".svg", ".png", ".ico"}},
}

// Slots hands back a clone of all six slots, preserving order. The returned slice is independent of the built-in list.
func Slots() []Slot { return slices.Clone(slots) }

// Extensions yields a cloned list of suffixes this slot accepts, ordered the same way paired files would be keyed.
func (s Slot) Extensions() []string { return slices.Clone(s.extensions) }

var contentTypes = map[string]string{
	// A charset in the header wins over the file's XML declaration, so a browser that opens the file
	// reads it as UTF-8, as the SVG checker did.
	".svg": "image/svg+xml; charset=utf-8",
	".png": "image/png",
	".ico": "image/x-icon",
}

// textFileTypes are the file types that may also be stored as text under data. PNG and ICO are binary and
// belong under binaryData: data holds UTF-8 text, so their bytes can be changed there. SVG is UTF-8 text,
// and oc create configmap --from-file puts such a file under data.
var textFileTypes = map[string]bool{".svg": true}

// SlotByFormName looks up the slot whose settings API name equals name.
func SlotByFormName(name string) (Slot, bool) {
	for _, s := range slots {
		if s.FormName == name {
			return s, true
		}
	}
	return Slot{}, false
}

// SlotForKey resolves which slot owns a given ConfigMap key.
func SlotForKey(key string) (Slot, bool) {
	for _, s := range slots {
		for _, ext := range s.extensions {
			if key == s.Key(ext) {
				return s, true
			}
		}
	}
	return Slot{}, false
}

// Key builds the ConfigMap key for ext on this slot (e.g. ".png", ".ico").
func (s Slot) Key(ext string) string { return s.Base + ext }

// ExtensionFor extracts a lower-case suffix from fileName when the slot allows it; otherwise it reports failure.
func (s Slot) ExtensionFor(fileName string) (string, bool) {
	ext := strings.ToLower(path.Ext(fileName))
	for _, allowed := range s.extensions {
		if ext == allowed {
			return ext, true
		}
	}
	return "", false
}

// FileTypeRefusal is the settings API's answer to an upload whose file type the slot does not
// accept, e.g. "logoLight: the file type is not allowed; use .svg, .png (tab icons add .ico)". It is
// built from the slots, so it follows when a file type is added.
func FileTypeRefusal(slot Slot) string {
	return slot.FormName + ": the file type is not allowed; use " + fileTypeHint(slots)
}

// fileTypeHint lists the file types every slot accepts, in the first slot's order, then the ones
// only the tab icons add: ".svg, .png (tab icons add .ico)".
func fileTypeHint(all []Slot) string {
	if len(all) == 0 {
		return ""
	}
	var shared, extra []string
	for _, ext := range all[0].extensions {
		if !slices.ContainsFunc(all, func(s Slot) bool { return !slices.Contains(s.extensions, ext) }) {
			shared = append(shared, ext)
		}
	}
	for _, s := range all {
		if s.FormName != slotFavicon && s.FormName != slotPortalFavicon {
			continue
		}
		for _, ext := range s.extensions {
			if !slices.Contains(shared, ext) && !slices.Contains(extra, ext) {
				extra = append(extra, ext)
			}
		}
	}
	hint := strings.Join(shared, ", ")
	if len(extra) > 0 {
		hint += " (tab icons add " + strings.Join(extra, ", ") + ")"
	}
	return hint
}

// ContentTypeFor maps the extension in name to an HTTP Content-Type for branding payloads.
func ContentTypeFor(name string) (string, bool) {
	ct, ok := contentTypes[strings.ToLower(path.Ext(name))]
	return ct, ok
}

var (
	pngSignature = []byte{0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'}
	icoHeader    = []byte{0, 0, 1, 0}
)

// fileProblem explains validation failure for data with suffix ext, or "" when checks succeed.
// Messages shown to users deliberately exclude the file name.
func fileProblem(ext string, data []byte) string {
	if len(data) == 0 || len(data) > MaxFileBytes {
		return fmt.Sprintf("the file must be 1 to %d bytes (%d KiB)", MaxFileBytes, MaxFileBytes/1024)
	}
	// Each allowed extension in slots must have a case arm below; a type without one is refused by
	// default, and TestEveryAllowedTypeAcceptsAValidFile breaks when you add an extension to a slot without one.
	switch ext {
	case ".svg":
		if rule := checkSVG(data); rule != "" {
			return rule.text()
		}
	case ".png":
		if !bytes.HasPrefix(data, pngSignature) {
			return "the file is not a PNG image"
		}
	case ".ico":
		if !bytes.HasPrefix(data, icoHeader) {
			return "the file is not an ICO icon"
		}
	default:
		return "the file type is not supported"
	}
	return ""
}
