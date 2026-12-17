package helper

import (
	"errors"
	"fmt"
	"net"
	"net/url"
	"strings"
)

func ValidateHTTPSUpstreamURL(raw string) error {
	parsed, err := url.Parse(raw)
	if err != nil {
		return errors.New("invalid upstream URL")
	}
	if parsed.Scheme != "https" || parsed.Host == "" || parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
		return errors.New("invalid upstream URL: expected HTTPS without credentials, query, or fragment")
	}
	return nil
}

func NormalizeHTTPSUpstreamURL(raw string) (string, error) {
	if err := ValidateHTTPSUpstreamURL(raw); err != nil {
		return "", err
	}
	return strings.TrimRight(raw, "/"), nil
}

// ValidateBFFDevURL validates an inter-BFF development override. Overrides are
// only permitted in dev mode, and plaintext HTTP is limited to loopback IP
// literals so a caller's bearer token cannot be forwarded to a remote host
// unencrypted.
func ValidateBFFDevURL(raw string, devMode bool) error {
	if raw == "" {
		return nil
	}
	if !devMode {
		return fmt.Errorf("inter-BFF development URL overrides are only permitted when DEV_MODE=true")
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("invalid inter-BFF development URL: %w", err)
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return fmt.Errorf("invalid inter-BFF development URL: scheme must be https (or http for a loopback IP literal)")
	}
	if parsed.Host == "" {
		return fmt.Errorf("invalid inter-BFF development URL: must be an absolute URL with a host")
	}
	if parsed.User != nil {
		return fmt.Errorf("invalid inter-BFF development URL: userinfo is not allowed")
	}
	if parsed.RawQuery != "" || parsed.Fragment != "" {
		return fmt.Errorf("invalid inter-BFF development URL: query string and fragment are not allowed")
	}
	if parsed.Scheme == "http" && !isLoopbackIP(parsed.Hostname()) {
		return fmt.Errorf("invalid inter-BFF development URL: plaintext HTTP is only allowed for loopback IP literals")
	}
	return nil
}

func isLoopbackIP(host string) bool {
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}
