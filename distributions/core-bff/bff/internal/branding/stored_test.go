package branding

import (
	"os"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// fullBrand returns a complete brand fixture: every string field filled in plus six binary entries, each with distinct content.
func fullBrand() (map[string]string, map[string][]byte) {
	data := map[string]string{
		KeyProductName: "Acme AI Cloud",
		KeyPortalName:  "Acme Model Portal",
		KeyAboutText:   "Acme AI Cloud is the AI platform for Acme.",
	}
	binaryData := map[string][]byte{
		"logo-light.png":        pngFile(1),
		"logo-dark.png":         pngFile(2),
		"favicon.ico":           icoFile(3),
		"portal-logo-light.png": pngFile(4),
		"portal-logo-dark.png":  pngFile(5),
		"portal-favicon.png":    pngFile(6),
	}
	return data, binaryData
}

func parse(t *testing.T, data map[string]string, binaryData map[string][]byte) *Stored {
	t.Helper()
	s, err := ParseStored(data, binaryData)
	require.NoError(t, err)
	require.NotNil(t, s)
	return s
}

func parseFullBrand(t *testing.T) *Stored {
	t.Helper()
	data, files := fullBrand()
	return parse(t, data, files)
}

func TestParseStoredAccepts(t *testing.T) {
	t.Run("an empty ConfigMap is no brand and no error", func(t *testing.T) {
		for _, data := range []map[string]string{nil, {}} {
			s, err := ParseStored(data, map[string][]byte{})
			assert.NoError(t, err)
			assert.Nil(t, s)
		}
	})
	t.Run("no value set and no file is no brand and no error", func(t *testing.T) {
		for _, data := range []map[string]string{
			{KeyProductName: ""},
			{KeyProductName: " \t"},
			{KeyProductName: string([]rune{0x200D}), KeyPortalName: string([]rune{0x200E, ' ', 0x200F})},
			{KeyProductName: "", KeyPortalName: "  ", KeyAboutText: " \r\n"},
		} {
			s, err := ParseStored(data, nil)
			assert.NoError(t, err)
			assert.Nil(t, s)
		}
	})
	t.Run("each value alone is a brand", func(t *testing.T) {
		assert.Equal(t, &Stored{PortalName: "Acme Portal", files: map[string]storedFile{}}, parse(t, map[string]string{KeyPortalName: "Acme Portal"}, nil))
		assert.Equal(t, &Stored{AboutText: "About", files: map[string]storedFile{}}, parse(t, map[string]string{KeyAboutText: "About"}, nil))
		for key, file := range map[string][]byte{"logo-light.png": pngFile(1), "logo-dark.png": pngFile(1), "favicon.ico": icoFile(1),
			"portal-logo-light.png": pngFile(1), "portal-logo-dark.png": pngFile(1), "portal-favicon.png": pngFile(1)} {
			s := parse(t, nil, map[string][]byte{key: file})
			assert.Empty(t, s.ProductName, key)
			assert.Len(t, s.files, 1, key)
		}
	})
	t.Run("a blank product name is ignored", func(t *testing.T) {
		s := parse(t, map[string]string{KeyProductName: " \t", KeyPortalName: "Acme Portal"}, map[string][]byte{"logo-light.png": pngFile(1)})
		assert.Empty(t, s.ProductName)
		assert.Equal(t, "Acme Portal", s.PortalName)
	})
	t.Run("a product name alone is a brand", func(t *testing.T) {
		s := parse(t, map[string]string{KeyProductName: "Acme"}, nil)
		assert.Equal(t, "Acme", s.ProductName)
		assert.Empty(t, s.files)
	})
	t.Run("a full brand with all six files is accepted", func(t *testing.T) {
		s := parseFullBrand(t)
		assert.Equal(t, "Acme Model Portal", s.PortalName)
		assert.Len(t, s.files, 6)
	})
	t.Run("the stored values are the normalised ones", func(t *testing.T) {
		s := parse(t, map[string]string{
			KeyProductName: "  Acme  ",
			KeyPortalName:  "\tAcme Portal ",
			KeyAboutText:   "Line one\r\nLine two  \r\n",
		}, nil)
		assert.Equal(t, "Acme", s.ProductName)
		assert.Equal(t, "Acme Portal", s.PortalName)
		assert.Equal(t, "Line one\nLine two", s.AboutText)
	})
	t.Run("a blank portal name is ignored", func(t *testing.T) {
		s := parse(t, map[string]string{KeyProductName: "Acme", KeyPortalName: "   "}, nil)
		assert.Empty(t, s.PortalName)
	})
	t.Run("a dark logo alone is accepted for the dashboard pair", func(t *testing.T) {
		parse(t, map[string]string{KeyProductName: "Acme"}, map[string][]byte{"logo-dark.png": pngFile(0)})
	})
	t.Run("a dark logo alone is accepted for the portal pair", func(t *testing.T) {
		parse(t, map[string]string{KeyProductName: "Acme"}, map[string][]byte{"portal-logo-dark.png": pngFile(0)})
	})
	t.Run("an SVG logo passes, under binaryData or under data", func(t *testing.T) {
		s := parse(t, map[string]string{KeyProductName: "Acme", "logo-dark.svg": string(svgFile(2))},
			map[string][]byte{"logo-light.svg": svgFile(1), "portal-favicon.svg": svgFile(3)})
		assert.Len(t, s.files, 3)
		for _, b := range []*Brand{s.For(UIDashboard), s.For(UIPortal)} {
			assert.Equal(t, "logo-light.svg", b.LogoLight.Name)
			assert.Equal(t, "image/svg+xml; charset=utf-8", b.LogoLight.ContentType)
			assert.Equal(t, svgFile(1), b.LogoLight.Data)
			assert.Equal(t, svgFile(2), b.LogoDark.Data, "the file under data is served as it is stored")
		}
		assert.Equal(t, "favicon.svg", s.For(UIPortal).Favicon.Name)
	})
	t.Run("an Inkscape export from the repo passes as a logo", func(t *testing.T) {
		inkscape, err := os.ReadFile("testdata/svg/exports/accept/odh-logo.svg")
		require.NoError(t, err)
		require.LessOrEqual(t, len(inkscape), MaxFileBytes)
		s := parse(t, map[string]string{KeyProductName: "Acme", "logo-light.svg": string(inkscape)}, nil)
		assert.Equal(t, inkscape, s.For(UIDashboard).LogoLight.Data)
	})
}

func TestParseStoredRefuses(t *testing.T) {
	product := map[string]string{KeyProductName: "Acme"}
	tooLarge := append(pngFile(0), make([]byte, MaxFileBytes)...)
	for _, tc := range []struct {
		rule       string
		data       map[string]string
		binaryData map[string][]byte
		want       string
	}{
		{
			rule: "keys that are not brand settings are counted and refused",
			data: map[string]string{KeyProductName: "Acme", "colors": "x", "fonts": "y"},
			want: "the ConfigMap has 2 key(s) that are not brand settings",
		},
		{
			rule:       "unknown keys are refused before any other check",
			data:       map[string]string{"colors": "x", "logo-light.png": "not a png"},
			binaryData: map[string][]byte{KeyAboutText: []byte("x"), "favicon.png": pngFile(0), "favicon.ico": icoFile(0)},
			want:       "the ConfigMap has 1 key(s) that are not brand settings",
		},
		{
			rule:       "a logo key with a type its slot does not take is not a brand setting",
			data:       product,
			binaryData: map[string][]byte{"logo-light.ico": icoFile(0)},
			want:       "the ConfigMap has 1 key(s) that are not brand settings",
		},
		{
			rule:       "a text key under binaryData is refused",
			data:       product,
			binaryData: map[string][]byte{KeyAboutText: []byte("About")},
			want:       "aboutText: must be under data, not binaryData",
		},
		{
			rule:       "two files for one slot are refused",
			data:       product,
			binaryData: map[string][]byte{"favicon.png": pngFile(0), "favicon.ico": icoFile(0)},
			want:       `favicon: there are two files, "favicon.png" and "favicon.ico"; keep one`,
		},
		{
			rule:       "two files for one slot are refused when one is under data",
			data:       map[string]string{KeyProductName: "Acme", "portal-favicon.ico": string(icoFile(0))},
			binaryData: map[string][]byte{"portal-favicon.png": pngFile(0)},
			want:       `portalFavicon: there are two files, "portal-favicon.png" and "portal-favicon.ico"; keep one`,
		},
		{
			rule: "a PNG file under data is refused",
			data: map[string]string{KeyProductName: "Acme", "logo-light.png": string(pngFile(0))},
			want: "logoLight: must be under binaryData, not data",
		},
		{
			rule: "an ICO file under data is refused",
			data: map[string]string{KeyProductName: "Acme", "favicon.ico": string(icoFile(0))},
			want: "favicon: must be under binaryData, not data",
		},
		{
			rule: "a file under data is refused before the product name is checked",
			data: map[string]string{KeyProductName: "Acme <b>", "portal-favicon.ico": string(icoFile(0))},
			want: "portalFavicon: must be under binaryData, not data",
		},
		{
			rule:       "a key under both data and binaryData is two files",
			data:       map[string]string{KeyProductName: "Acme", "logo-dark.png": string(pngFile(0))},
			binaryData: map[string][]byte{"logo-dark.png": pngFile(0)},
			want:       `logoDark: there are two files, "logo-dark.png" and "logo-dark.png"; keep one`,
		},
		{
			rule: "a product name of only a hidden character is refused, not ignored",
			data: map[string]string{KeyProductName: string(rune(0x200B))},
			want: "productName: must not contain <, > or control characters",
		},
		{
			rule: "the product name follows the name rules",
			data: map[string]string{KeyProductName: "Acme <b>"},
			want: "productName: must not contain <, > or control characters",
		},
		{
			rule: "a set portal name follows the name rules",
			data: map[string]string{KeyProductName: "Acme", KeyPortalName: strings.Repeat("p", 65)},
			want: "portalName: must be at most 64 characters",
		},
		{
			rule: "a portal name of only a hidden character is refused, not ignored",
			data: map[string]string{KeyProductName: "Acme", KeyPortalName: string(rune(0x200B))},
			want: "portalName: must not contain <, > or control characters",
		},
		{
			rule: "the About text follows its rules",
			data: map[string]string{KeyProductName: "Acme", KeyAboutText: "bell\a"},
			want: "aboutText: must not contain control characters other than newline and tab",
		},
		{
			rule:       "an empty file is refused",
			data:       product,
			binaryData: map[string][]byte{"favicon.png": {}},
			want:       "favicon: the file must be 1 to 131072 bytes (128 KiB); upload another file or remove it",
		},
		{
			rule:       "a file over 128 KiB is refused",
			data:       product,
			binaryData: map[string][]byte{"portal-logo-light.png": tooLarge},
			want:       "portalLogoLight: the file must be 1 to 131072 bytes (128 KiB); upload another file or remove it",
		},
		{
			rule:       "a .png file must be a PNG image",
			data:       product,
			binaryData: map[string][]byte{"logo-dark.png": icoFile(0)},
			want:       "logoDark: the file is not a PNG image; upload another file or remove it",
		},
		{
			rule:       "an .ico tab icon must be an ICO icon",
			data:       product,
			binaryData: map[string][]byte{"portal-favicon.ico": pngFile(0)},
			want:       "portalFavicon: the file is not an ICO icon; upload another file or remove it",
		},
		{
			rule: "the About text limit is 1,000 characters",
			data: map[string]string{KeyProductName: "Acme", KeyAboutText: strings.Repeat("a", 1001)},
			want: "aboutText: must be at most 1,000 characters",
		},
		{
			rule: "a name must be valid UTF-8",
			data: map[string]string{KeyProductName: "Acme\xff"},
			want: "productName: must be valid UTF-8 text",
		},
		{
			rule: "the About text must be valid UTF-8",
			data: map[string]string{KeyProductName: "Acme", KeyAboutText: "about\xff"},
			want: "aboutText: must be valid UTF-8 text",
		},
		{
			rule:       "a key with a type no slot takes is not a brand setting",
			data:       product,
			binaryData: map[string][]byte{"logo-light.gif": []byte("GIF89a")},
			want:       "the ConfigMap has 1 key(s) that are not brand settings",
		},
		{
			rule:       "a hostile SVG refuses the whole brand, and the refusal names the slot and the rule",
			data:       product,
			binaryData: map[string][]byte{"logo-light.png": pngFile(0), "logo-dark.svg": []byte(`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>`)},
			want:       "logoDark: the file is not an accepted SVG (logos may not contain scripts, event handlers, external references or style blocks); upload another file or remove it",
		},
		{
			rule: "an SVG under data that breaks a structure rule names that rule",
			data: map[string]string{KeyProductName: "Acme", "portal-favicon.svg": `<svg xmlns="http://www.w3.org/2000/svg"><use href="#nowhere"/></svg>`},
			want: "portalFavicon: the file is not an accepted SVG: a <use> pointing to an id not in the file; upload another file or remove it",
		},
		{
			rule:       "an SVG and a PNG for one slot are two files, the SVG named first",
			data:       product,
			binaryData: map[string][]byte{"logo-light.png": pngFile(0), "logo-light.svg": svgFile(0)},
			want:       `logoLight: there are two files, "logo-light.svg" and "logo-light.png"; keep one`,
		},
		{
			rule:       "an SVG key under both data and binaryData is two files",
			data:       map[string]string{KeyProductName: "Acme", "favicon.svg": string(svgFile(0))},
			binaryData: map[string][]byte{"favicon.svg": svgFile(0)},
			want:       `favicon: there are two files, "favicon.svg" and "favicon.svg"; keep one`,
		},
		// Sequencing check: each case violates two validators in a row; the error should come from whichever runs earlier.
		{
			rule:       "a text key under binaryData is refused before two files for one slot",
			data:       product,
			binaryData: map[string][]byte{KeyPortalName: []byte("Portal"), "favicon.png": pngFile(0), "favicon.ico": icoFile(0)},
			want:       "portalName: must be under data, not binaryData",
		},
		{
			rule:       "two files for one slot are refused before the product name is checked",
			data:       map[string]string{KeyProductName: "Acme <b>"},
			binaryData: map[string][]byte{"logo-dark.png": pngFile(0), "favicon.png": pngFile(0), "favicon.ico": icoFile(0)},
			want:       `favicon: there are two files, "favicon.png" and "favicon.ico"; keep one`,
		},
		{
			rule: "the product name is checked before the portal name",
			data: map[string]string{KeyProductName: "Acme <b>", KeyPortalName: strings.Repeat("p", 65)},
			want: "productName: must not contain <, > or control characters",
		},
		{
			rule: "the portal name is checked before the About text",
			data: map[string]string{KeyProductName: "Acme", KeyPortalName: "Portal\x00", KeyAboutText: "bell\a"},
			want: "portalName: must not contain <, > or control characters",
		},
		{
			rule: "the other values follow their rules without a product name",
			data: map[string]string{KeyAboutText: strings.Repeat("a", 1001)},
			want: "aboutText: must be at most 1,000 characters",
		},
		{
			rule:       "the names are checked before the files",
			data:       map[string]string{KeyProductName: "Acme", KeyAboutText: "bell\a"},
			binaryData: map[string][]byte{"logo-light.png": icoFile(0)},
			want:       "aboutText: must not contain control characters other than newline and tab",
		},
		{
			rule:       "files are checked in slot order and the first broken one is reported",
			data:       product,
			binaryData: map[string][]byte{"portal-logo-dark.png": {}, "logo-dark.png": icoFile(0)},
			want:       "logoDark: the file is not a PNG image; upload another file or remove it",
		},
	} {
		t.Run(tc.rule, func(t *testing.T) {
			s, err := ParseStored(tc.data, tc.binaryData)
			assert.Nil(t, s, "a refused brand is not returned in part")
			assert.EqualError(t, err, tc.want)
		})
	}
}

// Stored keeps its own copy of each file and hands out copies, so changing the caller's binaryData or a returned
// Asset.Data leaves the stored file as it was.
func TestStoredFilesCannotBeChangedFromOutside(t *testing.T) {
	logo := pngFile(1)
	s := parse(t, map[string]string{KeyProductName: "Acme"}, map[string][]byte{"logo-light.png": logo})
	wantHash := s.For(UIDashboard).LogoLight.Hash

	logo[len(logo)-1] = 9
	got := s.For(UIDashboard).LogoLight
	assert.Equal(t, pngFile(1), got.Data, "changing the caller's binaryData does not change the stored file")
	assert.Equal(t, wantHash, got.Hash)

	got.Data[len(got.Data)-1] = 9
	again := s.For(UIDashboard).LogoLight
	assert.Equal(t, pngFile(1), again.Data, "changing a returned asset does not change the stored file")
	assert.Equal(t, wantHash, again.Hash)
}

func TestParseStoredRefusalNeverRepeatsTheStoredValue(t *testing.T) {
	const canary = "CANARY-7f3a"
	for _, tc := range []struct {
		rule       string
		data       map[string]string
		binaryData map[string][]byte
	}{
		{"a refused product name", map[string]string{KeyProductName: "<" + canary + ">"}, nil},
		{"a refused portal name", map[string]string{KeyProductName: "Acme", KeyPortalName: canary + "\x00"}, nil},
		{"a refused About text", map[string]string{KeyProductName: "Acme", KeyAboutText: canary + "\a"}, nil},
		{"a refused file", map[string]string{KeyProductName: "Acme"}, map[string][]byte{"logo-light.png": []byte(canary)}},
		{"a refused SVG", map[string]string{KeyProductName: "Acme", "logo-light.svg": `<svg xmlns="http://www.w3.org/2000/svg"><` + canary + `/></svg>`}, nil},
		{"an unknown key's value", map[string]string{KeyProductName: "Acme", "colors": canary}, nil},
		{"an unknown key's name", map[string]string{KeyProductName: "Acme", canary: "x"}, map[string][]byte{canary + ".png": pngFile(0)}},
	} {
		t.Run(tc.rule, func(t *testing.T) {
			_, err := ParseStored(tc.data, tc.binaryData)
			require.Error(t, err)
			assert.NotContains(t, err.Error(), canary)
		})
	}
}
