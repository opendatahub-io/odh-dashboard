package main

import "testing"

func TestPlatformTypeOverride(t *testing.T) {
	tests := []struct {
		name                 string
		explicitPlatformType string
		modulePlatformType   string
		want                 string
	}{
		{
			name:               "uses XKS module platform type when explicit override is absent",
			modulePlatformType: "XKS",
			want:               "XKS",
		},
		{
			name:                 "explicit override takes precedence over module platform type",
			explicitPlatformType: "OpenDataHub",
			modulePlatformType:   "XKS",
			want:                 "OpenDataHub",
		},
		{
			name:               "does not consume unsupported module platform value",
			modulePlatformType: "OpenShift AI Self-Managed",
			want:               "",
		},
		{
			name: "uses auto detection when neither variable is set",
			want: "",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := platformTypeOverride(tt.explicitPlatformType, tt.modulePlatformType); got != tt.want {
				t.Errorf("platformTypeOverride(%q, %q) = %q, want %q", tt.explicitPlatformType, tt.modulePlatformType, got, tt.want)
			}
		})
	}
}
