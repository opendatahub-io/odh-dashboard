package branding

import (
	"errors"
	"strings"
	"unicode"
	"unicode/utf8"
)

// Constant names for branding strings; configuration holds these fields only under data.
const (
	KeyProductName = "productName"
	KeyPortalName  = "portalName"
	KeyAboutText   = "aboutText"
)

var textKeys = []string{KeyProductName, KeyPortalName, KeyAboutText}

const (
	maxNameRunes      = 64
	maxAboutTextRunes = 1000
)

// Messages omit the submitted string, so exposing them in the UI or logs does not leak user input.
var (
	errNameEmpty       = errors.New("must not be empty")
	errNameTooLong     = errors.New("must be at most 64 characters")
	errNameCharacters  = errors.New("must not contain <, > or control characters")
	errAboutTooLong    = errors.New("must be at most 1,000 characters")
	errAboutCharacters = errors.New("must not contain control characters other than newline and tab")
	errNotUTF8         = errors.New("must be valid UTF-8 text")
)

// checkName strips surrounding space from a product or portal name and validates it. After trim,
// an empty string returns errNameEmpty; whether the field is mandatory is up to the caller.
func checkName(raw string) (string, error) {
	if !utf8.ValidString(raw) {
		return "", errNotUTF8
	}
	name := strings.TrimSpace(raw)
	switch {
	case name == "":
		return "", errNameEmpty
	case utf8.RuneCountInString(name) > maxNameRunes:
		return "", errNameTooLong
	case strings.ContainsFunc(name, func(r rune) bool { return r == '<' || r == '>' || unicode.IsControl(r) }):
		return "", errNameCharacters
	}
	return name, nil
}

// checkAboutText maps CRLF to LF, removes trailing whitespace, then runs validation. About copy is
// plain text—front ends do not treat it as HTML, so tags and similar characters display verbatim.
func checkAboutText(raw string) (string, error) {
	if !utf8.ValidString(raw) {
		return "", errNotUTF8
	}
	text := strings.TrimRightFunc(strings.ReplaceAll(raw, "\r\n", "\n"), unicode.IsSpace)
	if utf8.RuneCountInString(text) > maxAboutTextRunes {
		return "", errAboutTooLong
	}
	if strings.ContainsFunc(text, func(r rune) bool { return r != '\n' && r != '\t' && unicode.IsControl(r) }) {
		return "", errAboutCharacters
	}
	return text, nil
}
