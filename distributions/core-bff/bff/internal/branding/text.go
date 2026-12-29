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
	errNameTooLong     = errors.New("must be at most 64 characters")
	errNameCharacters  = errors.New("must not contain <, > or control characters")
	errAboutTooLong    = errors.New("must be at most 1,000 characters")
	errAboutCharacters = errors.New("must not contain control characters other than newline and tab")
	errNotUTF8         = errors.New("must be valid UTF-8 text")
)

// isHiddenFormatting reports the runes that names and About text refuse: every format character
// (Unicode category Cf, as in Go's unicode tables) and the line and paragraph separators U+2028
// and U+2029. Cf holds the bidi embeddings, overrides and isolates, U+200B, U+2060, the invisible
// operators, the tag characters and U+FEFF; it also holds the tag-sequence flags (England,
// Scotland, Wales) and the visible Arabic, Syriac and Kaithi number and abbreviation signs, which
// are refused too. Six format characters stay allowed because names in some scripts need them:
// soft hyphen U+00AD, Arabic letter mark U+061C, ZWNJ U+200C, ZWJ U+200D (also in emoji
// sequences), and the direction marks LRM U+200E and RLM U+200F. The rule is about Cf, not every
// invisible character: U+034F, U+3164 and the variation selectors are not Cf and stay allowed
// (emoji need U+FE0F).
func isHiddenFormatting(r rune) bool {
	switch r {
	case 0x2028, 0x2029:
		return true
	case 0x00AD, 0x061C, 0x200C, 0x200D, 0x200E, 0x200F:
		return false
	}
	return unicode.Is(unicode.Cf, r)
}

// isInvisible reports the characters that show nothing by themselves: the format characters names may
// hold, and the rest of Unicode's Default_Ignorable_Code_Point, such as variation selectors and fillers.
func isInvisible(r rune) bool {
	return unicode.In(r, unicode.Cf, unicode.Other_Default_Ignorable_Code_Point, unicode.Variation_Selector)
}

// checkName trims outer whitespace on a product or portal name, then validates. Refused characters
// are checked first, and hidden formatting before the trim, so a name that holds any of them is
// refused with errNameCharacters even when it holds nothing else. No name is required: input that
// is empty or holds only whitespace and invisible characters (isInvisible) gives "", a name that is
// not set, so it never becomes a page title.
func checkName(raw string) (string, error) {
	if !utf8.ValidString(raw) {
		return "", errNotUTF8
	}
	name := strings.TrimSpace(raw)
	switch {
	case strings.ContainsFunc(raw, isHiddenFormatting),
		strings.ContainsFunc(name, func(r rune) bool { return r == '<' || r == '>' || unicode.IsControl(r) }):
		return "", errNameCharacters
	case !strings.ContainsFunc(name, func(r rune) bool { return !unicode.IsSpace(r) && !isInvisible(r) }):
		return "", nil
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
