package branding

import (
	"crypto/sha256"
	"encoding/hex"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func brandFor(t *testing.T, ui UI, data map[string]string, binaryData map[string][]byte) *Brand {
	t.Helper()
	b := parse(t, data, binaryData).For(ui)
	require.NotNil(t, b)
	return b
}

func TestDashboardView(t *testing.T) {
	t.Run("the dashboard shows the product name, the About text and its own files", func(t *testing.T) {
		data, files := fullBrand()
		b := brandFor(t, UIDashboard, data, files)
		assert.Equal(t, "Acme AI Cloud", b.Name)
		assert.Equal(t, "Acme AI Cloud is the AI platform for Acme.", b.AboutText)
		assert.Equal(t, files["logo-light.png"], b.LogoLight.Data)
		assert.Equal(t, files["logo-dark.png"], b.LogoDark.Data)
		assert.Equal(t, files["favicon.ico"], b.Favicon.Data)
	})
	t.Run("the dashboard never uses the portal's values", func(t *testing.T) {
		b := brandFor(t, UIDashboard, map[string]string{KeyProductName: "Acme", KeyPortalName: "Acme Portal"},
			map[string][]byte{"portal-logo-light.png": pngFile(1), "portal-favicon.png": pngFile(2)})
		assert.Equal(t, "Acme", b.Name)
		assert.Nil(t, b.LogoLight)
		assert.Nil(t, b.LogoDark)
		assert.Nil(t, b.Favicon)
	})
	t.Run("a brand with only portal values is a brand with nothing for the dashboard", func(t *testing.T) {
		b := brandFor(t, UIDashboard, map[string]string{KeyPortalName: "Acme Portal"}, map[string][]byte{"portal-favicon.png": pngFile(1)})
		assert.Equal(t, &Brand{ui: UIDashboard}, b)
	})
	t.Run("a name with no files is a brand with no files", func(t *testing.T) {
		b := brandFor(t, UIDashboard, map[string]string{KeyProductName: "Acme"}, nil)
		assert.Equal(t, "Acme", b.Name)
		assert.Empty(t, b.Assets())
	})
}

func TestPortalView(t *testing.T) {
	t.Run("the portal shows the portal name", func(t *testing.T) {
		b := brandFor(t, UIPortal, map[string]string{KeyProductName: "Acme", KeyPortalName: "Acme Portal"}, nil)
		assert.Equal(t, "Acme Portal", b.Name)
	})
	t.Run("without a portal name the portal shows the product name", func(t *testing.T) {
		b := brandFor(t, UIPortal, map[string]string{KeyProductName: "Acme"}, nil)
		assert.Equal(t, "Acme", b.Name)
	})
	t.Run("without a portal name and a product name the portal has no name", func(t *testing.T) {
		b := brandFor(t, UIPortal, nil, map[string][]byte{"logo-light.png": pngFile(1)})
		assert.Empty(t, b.Name)
		assert.Equal(t, pngFile(1), b.LogoLight.Data)
	})
	t.Run("the portal has no About text", func(t *testing.T) {
		data, files := fullBrand()
		assert.Empty(t, brandFor(t, UIPortal, data, files).AboutText)
	})
	t.Run("the portal shows its own logos and tab icon when they are set", func(t *testing.T) {
		data, files := fullBrand()
		b := brandFor(t, UIPortal, data, files)
		assert.Equal(t, files["portal-logo-light.png"], b.LogoLight.Data)
		assert.Equal(t, files["portal-logo-dark.png"], b.LogoDark.Data)
		assert.Equal(t, files["portal-favicon.png"], b.Favicon.Data)
	})
	t.Run("without portal logos the portal shows the dashboard logos", func(t *testing.T) {
		files := map[string][]byte{"logo-light.png": pngFile(1), "logo-dark.png": pngFile(2)}
		b := brandFor(t, UIPortal, map[string]string{KeyProductName: "Acme"}, files)
		assert.Equal(t, files["logo-light.png"], b.LogoLight.Data)
		assert.Equal(t, files["logo-dark.png"], b.LogoDark.Data)
	})
	t.Run("either portal logo makes the portal use the portal pair, not the dashboard's other logo", func(t *testing.T) {
		for portalKey, dashboardKey := range map[string]string{
			"portal-logo-light.png": "logo-dark.png",
			"portal-logo-dark.png":  "logo-light.png",
		} {
			files := map[string][]byte{"logo-light.png": pngFile(1), "logo-dark.png": pngFile(2), portalKey: pngFile(3)}
			b := brandFor(t, UIPortal, map[string]string{KeyProductName: "Acme"}, files)
			assert.Equal(t, pngFile(3), b.LogoLight.Data, portalKey)
			assert.Equal(t, pngFile(3), b.LogoDark.Data, portalKey)
			for _, a := range b.Assets() {
				assert.NotEqual(t, files[dashboardKey], a.Data, portalKey)
			}
		}
	})
	t.Run("without a portal tab icon the portal shows the dashboard's", func(t *testing.T) {
		b := brandFor(t, UIPortal, map[string]string{KeyProductName: "Acme"}, map[string][]byte{"favicon.ico": icoFile(1)})
		assert.Equal(t, icoFile(1), b.Favicon.Data)
		assert.Equal(t, "image/x-icon", b.Favicon.ContentType)
	})
	t.Run("the portal's files are served under the same names as the dashboard's", func(t *testing.T) {
		data, files := fullBrand()
		b := brandFor(t, UIPortal, data, files)
		assert.Equal(t, "logo-light.png", b.LogoLight.Name)
		assert.Equal(t, "logo-dark.png", b.LogoDark.Name)
		assert.Equal(t, "favicon.png", b.Favicon.Name)
		assert.Nil(t, b.FindByName("portal-logo-light.png"))
	})
}

func TestOneLogoServesBothThemes(t *testing.T) {
	for _, tc := range []struct {
		rule string
		ui   UI
		key  string
	}{
		{"a dashboard light logo alone is used in the dark theme too", UIDashboard, "logo-light.png"},
		{"a dashboard dark logo alone is used in the light theme too", UIDashboard, "logo-dark.png"},
		{"a portal light logo alone is used in the dark theme too", UIPortal, "portal-logo-light.png"},
		{"a portal dark logo alone is used in the light theme too", UIPortal, "portal-logo-dark.png"},
	} {
		t.Run(tc.rule, func(t *testing.T) {
			b := brandFor(t, tc.ui, map[string]string{KeyProductName: "Acme"}, map[string][]byte{tc.key: pngFile(7)})
			require.NotNil(t, b.LogoLight)
			assert.Same(t, b.LogoLight, b.LogoDark)
			assert.Equal(t, pngFile(7), b.LogoLight.Data)
			assert.Len(t, b.Assets(), 1, "the one file is listed once")
		})
	}
}

func TestViewWithoutABrandOrAUI(t *testing.T) {
	t.Run("no brand gives no view", func(t *testing.T) {
		var s *Stored
		assert.Nil(t, s.For(UIDashboard))
	})
	t.Run("branding off gives no view", func(t *testing.T) {
		assert.Nil(t, parseFullBrand(t).For(UINone))
	})
	t.Run("an unknown UI gives no view", func(t *testing.T) {
		assert.Nil(t, parseFullBrand(t).For(UI("Dashboard")))
	})
}

func TestAssets(t *testing.T) {
	data, files := fullBrand()
	b := brandFor(t, UIDashboard, data, files)

	t.Run("a file's hash is the first 16 hex characters of its SHA-256", func(t *testing.T) {
		sum := sha256.Sum256(files["logo-light.png"])
		assert.Equal(t, hex.EncodeToString(sum[:])[:16], b.LogoLight.Hash)
	})
	t.Run("the content type follows the stored extension", func(t *testing.T) {
		assert.Equal(t, "image/png", b.LogoLight.ContentType)
		assert.Equal(t, "image/x-icon", b.Favicon.ContentType)
	})
	t.Run("files are found by their served name", func(t *testing.T) {
		assert.Len(t, b.Assets(), 3)
		assert.Same(t, b.Favicon, b.FindByName("favicon.ico"))
		assert.Nil(t, b.FindByName("favicon.png"))
	})
	t.Run("no brand has no files", func(t *testing.T) {
		var none *Brand
		assert.Empty(t, none.Assets())
		assert.Nil(t, none.FindByName("favicon.ico"))
	})
}
