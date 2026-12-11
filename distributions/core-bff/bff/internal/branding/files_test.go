package branding

import (
	"bytes"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// pngFile and icoFile assemble the smallest []byte blobs that clear validation: magic bytes for the format, then a single appended byte.
// That last byte keeps fixtures distinct so the two helpers cannot produce the same bytes when tests hash them.
func pngFile(extra byte) []byte { return append(bytes.Clone(pngSignature), extra) }
func icoFile(extra byte) []byte { return append(bytes.Clone(icoHeader), extra) }

func TestFileSlots(t *testing.T) {
	for _, tc := range []struct {
		formName   string
		base       string
		extensions []string
	}{
		{"logoLight", "logo-light", []string{".png"}},
		{"logoDark", "logo-dark", []string{".png"}},
		{"favicon", "favicon", []string{".png", ".ico"}},
		{"portalLogoLight", "portal-logo-light", []string{".png"}},
		{"portalLogoDark", "portal-logo-dark", []string{".png"}},
		{"portalFavicon", "portal-favicon", []string{".png", ".ico"}},
	} {
		t.Run(tc.formName+" is stored as "+tc.base+" plus its extension", func(t *testing.T) {
			slot, ok := SlotByFormName(tc.formName)
			require.True(t, ok)
			assert.Equal(t, tc.base, slot.Base)
			assert.Equal(t, tc.extensions, slot.Extensions)
			for _, ext := range tc.extensions {
				got, ok := SlotForKey(tc.base + ext)
				require.True(t, ok, tc.base+ext)
				assert.Equal(t, tc.formName, got.FormName)
			}
		})
	}
	assert.Len(t, Slots, 6, "there are six slots")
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
		for name, want := range map[string]string{"logo-light.png": "image/png", "favicon.ico": "image/x-icon"} {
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
	} {
		t.Run(tc.rule, func(t *testing.T) {
			assert.Equal(t, tc.want, fileProblem(tc.ext, tc.data))
		})
	}
}

// Slots need a content check per allowed extension; otherwise any bytes would be accepted. Hook up the SVG verifier
// once .svg lands in Slots—if you skip that step, this test fails on purpose.
func TestEveryAllowedTypeHasAContentCheck(t *testing.T) {
	for _, slot := range Slots {
		for _, ext := range slot.Extensions {
			assert.NotEmpty(t, fileProblem(ext, []byte("not an image")), "%s %s", slot.FormName, ext)
		}
	}
}
