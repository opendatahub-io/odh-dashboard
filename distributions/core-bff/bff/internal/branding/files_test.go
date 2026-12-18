package branding

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// pngFile and icoFile construct minimal []byte payloads that still satisfy validation: leading magic for the format, then one extra byte.
// That suffix separates fixtures so neither helper emits identical bytes when tests hash outputs.
// Magic sequences are encoded from the format specs instead of importing package constants, which means regressions in constants surface in tests.
// PNG: eight-byte signature 137 80 78 71 13 10 26 10 per the PNG specification, section 5.2.
// ICO: ICONDIR reserved word 0 and image type 1, encoded as little-endian 16-bit values.
var (
	specPNGSignature = []byte{0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A}
	specICOHeader    = []byte{0x00, 0x00, 0x01, 0x00}
)

func pngFile(extra byte) []byte { return append(bytes.Clone(specPNGSignature), extra) }
func icoFile(extra byte) []byte { return append(bytes.Clone(specICOHeader), extra) }

// svgFile is a small SVG the checker accepts. The id makes files with different n differ.
func svgFile(n byte) []byte {
	return []byte(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect id="r` + string('a'+n%26) + `" width="1" height="1"/></svg>`)
}

// The table writes the slot contract out on purpose: form names and ConfigMap keys are shared with the operator
// and the UI. A test that read its expectations from Slots() would still pass after a rename.
func TestFileSlots(t *testing.T) {
	for _, tc := range []struct {
		formName   string
		base       string
		extensions []string
	}{
		{"logoLight", "logo-light", []string{".svg", ".png"}},
		{"logoDark", "logo-dark", []string{".svg", ".png"}},
		{"favicon", "favicon", []string{".svg", ".png", ".ico"}},
		{"portalLogoLight", "portal-logo-light", []string{".svg", ".png"}},
		{"portalLogoDark", "portal-logo-dark", []string{".svg", ".png"}},
		{"portalFavicon", "portal-favicon", []string{".svg", ".png", ".ico"}},
	} {
		t.Run(tc.formName+" is stored as "+tc.base+" plus its extension", func(t *testing.T) {
			slot, ok := SlotByFormName(tc.formName)
			require.True(t, ok)
			assert.Equal(t, tc.base, slot.Base)
			assert.Equal(t, tc.extensions, slot.Extensions())
			for _, ext := range tc.extensions {
				got, ok := SlotForKey(tc.base + ext)
				require.True(t, ok, tc.base+ext)
				assert.Equal(t, tc.formName, got.FormName)
			}
		})
	}
	assert.Len(t, Slots(), 6, "there are six slots")
}

func TestSlotsCannotBeChangedFromOutside(t *testing.T) {
	logo := map[string]string{KeyProductName: "Acme"}
	accepted := func() bool {
		s, err := ParseStored(logo, map[string][]byte{"logo-light.png": pngFile(0)})
		return err == nil && s != nil
	}
	require.True(t, accepted())
	before := Slots()

	got := Slots()
	got[0].FormName, got[0].Base = "changed", "changed"
	got = append(got[:0], got[1:]...)
	exts := got[0].Extensions()
	exts[0] = ".gif"
	bySlot, _ := SlotByFormName("logoLight")
	bySlot.Base = "changed"
	byKey, _ := SlotForKey("favicon.ico")
	byKey.Extensions()[1] = ".gif"

	assert.Equal(t, before, Slots(), "the slots are unchanged")
	assert.Equal(t, []string{".svg", ".png"}, Slots()[1].Extensions())
	assert.True(t, accepted(), "a light logo is still accepted")
	_, err := ParseStored(logo, map[string][]byte{"changed.png": pngFile(0)})
	assert.EqualError(t, err, "the ConfigMap has 1 key(s) that are not brand settings")
	_, ok := SlotForKey("favicon.ico")
	assert.True(t, ok, "the tab icon still takes .ico")
}

func TestIsServedName(t *testing.T) {
	for _, name := range []string{"logo-light.png", "logo-dark.png", "favicon.png", "favicon.ico"} {
		assert.True(t, IsServedName(name), name)
	}
	for _, name := range []string{
		"portal-favicon.png", "portal-favicon.ico", "portal-logo-light.png", "portal-logo-dark.png",
		"logo-light.ico", "logo-dark.ico", "Favicon.ico", "favicon.ICO", "favicon", "logo-light",
		"acme/favicon.ico", "branding.json", "",
	} {
		assert.False(t, IsServedName(name), name)
	}
}

// The wrong-file-type text is built from the slots, with SVG first, as docs/branding-settings.md
// has it.
func TestFileTypeRefusal(t *testing.T) {
	logoLight, _ := SlotByFormName("logoLight")
	assert.Equal(t, "logoLight: the file type is not allowed; use .svg, .png (tab icons add .ico)", FileTypeRefusal(logoLight))

	assert.Equal(t, ".svg, .png", fileTypeHint(Slots()[:2]), "no tab icon: nothing added")
	assert.Equal(t, "", fileTypeHint(nil))
}

// The settings API doc and the OpenAPI spec give the wrong-file-type text as the code builds it,
// so a file type added to a slot fails here until both are updated. Paths are relative to this
// package.
func TestFileTypeRefusalIsDocumented(t *testing.T) {
	want := "<slot>: the file type is not allowed; use " + fileTypeHint(slots)
	for _, path := range []string{"../../../../../docs/branding-settings.md", "../../openapi/src/core-bff.yaml"} {
		raw, err := os.ReadFile(filepath.Clean(path))
		require.NoError(t, err)
		assert.True(t, strings.Contains(string(raw), want), "%s does not give the text %q", path, want)
	}
}

func TestSlotLookups(t *testing.T) {
	t.Run("ICO is for the tab icons only", func(t *testing.T) {
		_, ok := SlotForKey("logo-dark.ico")
		assert.False(t, ok)
		_, ok = SlotForKey("portal-logo-light.ico")
		assert.False(t, ok)
	})
	t.Run("a key that is not a slot file belongs to no slot", func(t *testing.T) {
		_, ok := SlotForKey("branding.json")
		assert.False(t, ok)
		_, ok = SlotForKey("Logo-Light.png")
		assert.False(t, ok, "keys are matched exactly")
	})
	t.Run("slots are looked up by form name, not by key", func(t *testing.T) {
		_, ok := SlotByFormName("logo-light")
		assert.False(t, ok)
	})
	t.Run("an upload's extension is matched without regard to case", func(t *testing.T) {
		favicon, _ := SlotByFormName("portalFavicon")
		ext, ok := favicon.ExtensionFor("My Icon.ICO")
		assert.True(t, ok)
		assert.Equal(t, ".ico", ext)
		assert.Equal(t, "portal-favicon.ico", favicon.Key(ext))
	})
	t.Run("an upload with a type the slot does not take is refused", func(t *testing.T) {
		logo, _ := SlotByFormName("logoLight")
		_, ok := logo.ExtensionFor("logo.ico")
		assert.False(t, ok)
		_, ok = logo.ExtensionFor("logo.png.exe")
		assert.False(t, ok)
	})
	t.Run("the content type comes from the extension", func(t *testing.T) {
		for name, want := range map[string]string{"logo-light.svg": "image/svg+xml; charset=utf-8", "logo-light.png": "image/png", "favicon.ico": "image/x-icon"} {
			ct, ok := ContentTypeFor(name)
			assert.True(t, ok)
			assert.Equal(t, want, ct, name)
		}
		_, ok := ContentTypeFor("logo.gif")
		assert.False(t, ok)
	})
}

func TestFileRules(t *testing.T) {
	for _, tc := range []struct {
		rule string
		ext  string
		data []byte
		want string
	}{
		{"a PNG starts with the PNG signature", ".png", pngFile(0), ""},
		{"an ICO starts with the ICO header", ".ico", icoFile(0), ""},
		{"128 KiB is allowed", ".png", append(pngFile(0), make([]byte, MaxFileBytes-len(pngFile(0)))...), ""},
		{"an empty file is refused", ".png", nil, "the file must be 1 to 131072 bytes (128 KiB)"},
		{"a file over 128 KiB is refused", ".png", append(pngFile(0), make([]byte, MaxFileBytes)...), "the file must be 1 to 131072 bytes (128 KiB)"},
		{"one byte over 128 KiB is refused", ".png", append(pngFile(0), make([]byte, MaxFileBytes+1-len(pngFile(0)))...), "the file must be 1 to 131072 bytes (128 KiB)"},
		{"a .png without the PNG signature is refused", ".png", icoFile(0), "the file is not a PNG image"},
		{"an .ico without the ICO header is refused", ".ico", pngFile(0), "the file is not an ICO icon"},
		{"an SVG that passes the checker is accepted", ".svg", svgFile(0), ""},
		{"an SVG over 128 KiB is refused before it is read", ".svg", append(svgFile(0), make([]byte, MaxFileBytes)...), "the file must be 1 to 131072 bytes (128 KiB)"},
		{"an SVG with a script gets the general SVG text", ".svg", []byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`), "the file is not an accepted SVG (logos may not contain scripts, event handlers, external references or style blocks)"},
		{"an SVG that breaks a structure rule gets that rule's text", ".svg", []byte(`<svg xmlns="http://www.w3.org/2000/svg"><use href="#nowhere"/></svg>`), "the file is not an accepted SVG: a <use> pointing to an id not in the file"},
		{"a PNG named .svg is refused", ".svg", pngFile(0), "the file is not an accepted SVG (logos may not contain scripts, event handlers, external references or style blocks)"},
		{"a type with no content check is refused", ".gif", pngFile(0), "the file type is not supported"},
	} {
		t.Run(tc.rule, func(t *testing.T) {
			assert.Equal(t, tc.want, fileProblem(tc.ext, tc.data))
		})
	}
}

func TestFileSignaturesFromTheSpecifications(t *testing.T) {
	for _, tc := range []struct {
		ext   string
		magic []byte
		want  string
	}{
		{".png", specPNGSignature, "the file is not a PNG image"},
		{".ico", specICOHeader, "the file is not an ICO icon"},
	} {
		t.Run(tc.ext+" with the specified magic bytes is accepted", func(t *testing.T) {
			assert.Empty(t, fileProblem(tc.ext, append(bytes.Clone(tc.magic), 0)))
		})
		for i := range tc.magic {
			t.Run(tc.ext+" with one magic byte off is refused", func(t *testing.T) {
				data := append(bytes.Clone(tc.magic), 0)
				data[i]++
				assert.Equal(t, tc.want, fileProblem(tc.ext, data), "byte %d", i)
			})
		}
		t.Run(tc.ext+" with only part of the magic bytes is refused", func(t *testing.T) {
			assert.Equal(t, tc.want, fileProblem(tc.ext, tc.magic[:len(tc.magic)-1]))
		})
	}
}

// Every permitted extension on a slot must run a content check; lacking one, arbitrary byte strings would be admitted.
func TestEveryAllowedTypeHasAContentCheck(t *testing.T) {
	for _, slot := range Slots() {
		for _, ext := range slot.Extensions() {
			assert.NotEmpty(t, fileProblem(ext, []byte("not an image")), "%s %s", slot.FormName, ext)
		}
	}
}

// A type added to a slot without its own case falls through to the default refusal, so a valid file of that type
// fails here. Add a valid file to the table together with the new case.
func TestEveryAllowedTypeAcceptsAValidFile(t *testing.T) {
	valid := map[string][]byte{".svg": svgFile(0), ".png": pngFile(0), ".ico": icoFile(0)}
	for _, slot := range Slots() {
		for _, ext := range slot.Extensions() {
			data, ok := valid[ext]
			require.True(t, ok, "no valid %s file in the table", ext)
			assert.Empty(t, fileProblem(ext, data), "%s %s", slot.FormName, ext)
			ct, ok := ContentTypeFor(slot.Key(ext))
			assert.True(t, ok && ct != "", "%s %s has no Content-Type", slot.FormName, ext)
		}
	}
}
