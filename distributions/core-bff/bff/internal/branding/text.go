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

// isHiddenFormatting detects invisible and bidi-altering runes that names and About text reject:
// bidi embeddings, overrides and isolates (U+202A-U+202E, U+2066-U+2069), U+200B, U+2060,
// U+FEFF, and line or paragraph separators U+2028 and U+2029. ZWNJ, ZWJ, soft hyphen, and
// direction marks LRM, RLM and ALM remain permitted because authentic names may include them.
func isHiddenFormatting(r rune) bool {
	switch {
	case r >= 0x202A && r <= 0x202E, r >= 0x2066 && r <= 0x2069:
		return true
	}
	switch r {
	case 0x200B, 0x2060, 0xFEFF, 0x2028, 0x2029:
		return true
	}
	return false
}

// checkName trims outer whitespace on a product or portal name, then validates. Refused characters
// are checked first, and hidden formatting before the trim, so a name that holds any of them is
// refused with errNameCharacters even when it holds nothing else. Input that is only whitespace
// yields errNameEmpty; callers choose whether emptiness is acceptable.
func checkName(raw string) (string, error) {
	if !utf8.ValidString(raw) {
		return "", errNotUTF8
	}
	name := strings.TrimSpace(raw)
	switch {
	case strings.ContainsFunc(raw, isHiddenFormatting),
		strings.ContainsFunc(name, func(r rune) bool { return r == '<' || r == '>' || unicode.IsControl(r) }):
		return "", errNameCharacters
	case name == "":
		return "", errNameEmpty
	case utf8.RuneCountInString(name) > maxNameRunes:
		return "", errNameTooLong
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
	if strings.ContainsFunc(raw, isHiddenFormatting) || strings.ContainsFunc(text, func(r rune) bool {
		return r != '\n' && r != '\t' && unicode.IsControl(r)
	}) {
		return "", errAboutCharacters
	}
	return text, nil
}
