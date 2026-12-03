package config

import (
	"strings"
	"testing"
)

func TestEnvConfigValidateDisabledAuthRequiresDevMode(t *testing.T) {
	tests := []struct {
		name    string
		config  EnvConfig
		wantErr string
	}{
		{name: "production disabled auth", config: EnvConfig{AuthMethod: AuthMethodDisabled}, wantErr: "disabled authentication"},
		{name: "development disabled auth", config: EnvConfig{AuthMethod: AuthMethodDisabled, DevMode: true}},
		{name: "production secure auth", config: EnvConfig{AuthMethod: AuthMethodUser}},
		{
			name: "production MaaS BFF dev URL is rejected",
			config: EnvConfig{
				AuthMethod:    AuthMethodUser,
				BFFMaaSDevURL: "http://localhost:8081/api/v1",
			},
			wantErr: "BFF MaaS dev URL",
		},
		{
			name: "development MaaS BFF dev URL is accepted",
			config: EnvConfig{
				AuthMethod:    AuthMethodUser,
				DevMode:       true,
				BFFMaaSDevURL: "http://localhost:8081/api/v1",
			},
		},
		{
			name: "production MaaS header must match request identity header",
			config: EnvConfig{
				AuthMethod:             AuthMethodUser,
				AuthTokenHeader:        "Authorization",
				BFFMaaSAuthTokenHeader: "x-forwarded-access-token",
			},
			wantErr: "BFF MaaS auth header",
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := tt.config.Validate()
			if tt.wantErr == "" {
				if err != nil {
					t.Fatalf("Validate() error = %v", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tt.wantErr) {
				t.Fatalf("Validate() error = %v, want %q", err, tt.wantErr)
			}
		})
	}
}
