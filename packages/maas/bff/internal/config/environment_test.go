package config

import "testing"

func TestValidateRejectsInsecureSkipVerifyOutsideDevelopment(t *testing.T) {
	err := EnvConfig{InsecureSkipVerify: true}.Validate()
	if err == nil {
		t.Fatal("expected error when insecure-skip-verify is enabled outside development mode")
	}
}

func TestValidateAllowsInsecureSkipVerifyInDevelopment(t *testing.T) {
	if err := (EnvConfig{DevMode: true, InsecureSkipVerify: true}).Validate(); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}
