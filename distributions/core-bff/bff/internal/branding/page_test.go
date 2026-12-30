package branding

import (
	"encoding/json"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestPageData(t *testing.T) {
	t.Run("the dashboard's file addresses are under /branding/", func(t *testing.T) {
		data, files := fullBrand()
		b := brandFor(t, UIDashboard, data, files)
		assert.Equal(t, PageBranding{
			AppName:   "Acme AI Cloud",
			AboutText: "Acme AI Cloud is the AI platform for Acme.",
			LogoLight: "/branding/logo-light.png?v=" + b.LogoLight.Hash,
			LogoDark:  "/branding/logo-dark.png?v=" + b.LogoDark.Hash,
			Favicon:   "/branding/favicon.ico?v=" + b.Favicon.Hash,
		}, b.PageData())
	})
	t.Run("the portal's file addresses are under /maas-portal/branding/ and it has no About text", func(t *testing.T) {
		data, files := fullBrand()
		b := brandFor(t, UIPortal, data, files)
		assert.Equal(t, PageBranding{
			AppName:   "Acme Model Portal",
			LogoLight: "/maas-portal/branding/logo-light.png?v=" + b.LogoLight.Hash,
			LogoDark:  "/maas-portal/branding/logo-dark.png?v=" + b.LogoDark.Hash,
			Favicon:   "/maas-portal/branding/favicon.png?v=" + b.Favicon.Hash,
		}, b.PageData())
	})
	t.Run("a logo used in both themes has one address", func(t *testing.T) {
		b := brandFor(t, UIDashboard, map[string]string{KeyProductName: "Acme"}, map[string][]byte{"logo-dark.png": pngFile(0)})
		page := b.PageData()
		assert.Equal(t, "/branding/logo-dark.png?v="+b.LogoDark.Hash, page.LogoLight)
		assert.Equal(t, page.LogoLight, page.LogoDark)
	})
	t.Run("no brand gives empty page data and does not panic", func(t *testing.T) {
		var b *Brand
		assert.NotPanics(t, func() { assert.Equal(t, PageBranding{}, b.PageData()) })
		var s *Stored
		assert.Equal(t, PageBranding{}, s.For(UIDashboard).PageData())
	})
	t.Run("a brand without a name for the UI has no appName", func(t *testing.T) {
		b := brandFor(t, UIDashboard, map[string]string{KeyPortalName: "Acme Portal"}, map[string][]byte{"logo-light.png": pngFile(1)})
		out, err := json.Marshal(b.PageData())
		require.NoError(t, err)
		logo := "/branding/logo-light.png?v=" + b.LogoLight.Hash
		assert.JSONEq(t, `{"logoLight":"`+logo+`","logoDark":"`+logo+`"}`, string(out))
	})
	t.Run("a brand without files carries only the name", func(t *testing.T) {
		b := brandFor(t, UIDashboard, map[string]string{KeyProductName: "Acme"}, nil)
		out, err := json.Marshal(b.PageData())
		require.NoError(t, err)
		assert.JSONEq(t, `{"appName":"Acme"}`, string(out))
	})
}

func TestFileAddresses(t *testing.T) {
	address := func(logo []byte) string {
		b := brandFor(t, UIDashboard, map[string]string{KeyProductName: "Acme"}, map[string][]byte{"logo-light.png": logo})
		return b.PageData().LogoLight
	}
	t.Run("a file's address changes when its bytes change", func(t *testing.T) {
		assert.NotEqual(t, address(pngFile(1)), address(pngFile(2)))
	})
	t.Run("the same bytes keep the same address", func(t *testing.T) {
		assert.Equal(t, address(pngFile(1)), address(pngFile(1)))
	})
	t.Run("the address names no brand and changes only in its hash", func(t *testing.T) {
		assert.Regexp(t, `^/branding/logo-light\.png\?v=[0-9a-f]{16}$`, address(pngFile(1)))
	})
}
