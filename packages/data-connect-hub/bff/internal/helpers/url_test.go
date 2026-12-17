package helper

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestNormalizeHTTPSUpstreamURL(t *testing.T) {
	url, err := NormalizeHTTPSUpstreamURL("https://gateway.example.com///")

	require.NoError(t, err)
	require.Equal(t, "https://gateway.example.com", url)
}

func TestNormalizeHTTPSUpstreamURLRejectsNonHTTPS(t *testing.T) {
	_, err := NormalizeHTTPSUpstreamURL("http://gateway.example.com")

	require.Error(t, err)
}

func TestValidateHTTPSUpstreamURLDoesNotExposeCredentials(t *testing.T) {
	_, err := NormalizeHTTPSUpstreamURL("https://user:password@internal.example")

	require.Error(t, err)
	require.NotContains(t, err.Error(), "password")
}

func TestValidateBFFDevURL(t *testing.T) {
	tests := []struct {
		name    string
		raw     string
		devMode bool
		wantErr bool
	}{
		{name: "empty", raw: "", devMode: false},
		{name: "https dev", raw: "https://registry.example.com/api/v1", devMode: true},
		{name: "loopback http dev", raw: "http://127.0.0.1:4005/api/v1", devMode: true},
		{name: "ipv6 loopback http dev", raw: "http://[::1]:4000/api/v1", devMode: true},
		{name: "https non-dev", raw: "https://registry.example.com/api/v1", devMode: false, wantErr: true},
		{name: "remote http dev", raw: "http://registry.example.com/api/v1", devMode: true, wantErr: true},
		{name: "loopback http non-dev", raw: "http://127.0.0.1:4005/api/v1", devMode: false, wantErr: true},
		{name: "userinfo", raw: "https://user:pass@registry.example.com/api/v1", devMode: true, wantErr: true},
		{name: "query", raw: "https://registry.example.com/api/v1?x=1", devMode: true, wantErr: true},
		{name: "fragment", raw: "https://registry.example.com/api/v1#frag", devMode: true, wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := ValidateBFFDevURL(tt.raw, tt.devMode)
			if tt.wantErr {
				require.Error(t, err)
				return
			}
			require.NoError(t, err)
		})
	}
}
