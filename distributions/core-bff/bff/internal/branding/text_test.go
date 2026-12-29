package branding

import (
	"fmt"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestNameRules(t *testing.T) {
	for _, tc := range []struct {
		rule string
		in   string
		want string
		err  error
	}{
		{"a name is trimmed", "  Acme AI Cloud \t", "Acme AI Cloud", nil},
		{"64 characters are allowed, counted as characters, not bytes", strings.Repeat("é", 64), strings.Repeat("é", 64), nil},
		{"an empty name is a name that is not set", "", "", nil},
		{"a blank name is a name that is not set", " \t ", "", nil},
		{"65 characters are too long", strings.Repeat("a", 65), "", errNameTooLong},
		{"< is not allowed", "Acme <b>", "", errNameCharacters},
		{"> is not allowed", "Acme > Corp", "", errNameCharacters},
		{"a newline is a control character", "Acme\nCorp", "", errNameCharacters},
		{"a C1 control character is not allowed", "Acme\u0085Corp", "", errNameCharacters},
		{"NUL is not allowed", "Acme\x00", "", errNameCharacters},
		{"the name must be valid UTF-8", "Acme\xff", "", errNotUTF8},
	} {
		t.Run(tc.rule, func(t *testing.T) {
			got, err := checkName(tc.in)
			assert.ErrorIs(t, err, tc.err)
			if tc.err == nil {
				assert.NoError(t, err)
			}
			assert.Equal(t, tc.want, got)
		})
	}
}

func TestInvisibleNameIsNotSet(t *testing.T) {
	for _, tc := range []struct {
		rule string
		in   []rune
	}{
		{"a zero width joiner", []rune{0x200D}},
		{"direction marks", []rune{0x200E, 0x200F, 0x061C}},
		{"a soft hyphen and a non-joiner with spaces around and between", []rune{' ', 0x00AD, ' ', 0x200C, '\t'}},
		{"a variation selector", []rune{0xFE0F}},
		{"fillers and a grapheme joiner", []rune{0x3164, 0x115F, 0x034F}},
		{"more than 64 of them", []rune(strings.Repeat(string(rune(0x200D)), 65))},
	} {
		t.Run(tc.rule, func(t *testing.T) {
			got, err := checkName(string(tc.in))
			assert.NoError(t, err)
			assert.Empty(t, got)
		})
	}
}

func TestAboutTextRules(t *testing.T) {
	for _, tc := range []struct {
		rule string
		in   string
		want string
		err  error
	}{
		{"CRLF is stored as LF", "Line one\r\nLine two", "Line one\nLine two", nil},
		{"newline and tab are allowed", "a\n\tb", "a\n\tb", nil},
		{"only trailing whitespace is dropped", "  Indented.\n\nSecond.  \r\n\t", "  Indented.\n\nSecond.", nil},
		{"an empty About text is allowed", "", "", nil},
		{"1,000 characters are allowed", strings.Repeat("a", 1000), strings.Repeat("a", 1000), nil},
		{"the limit counts characters, not bytes", strings.Repeat("é", 1000), strings.Repeat("é", 1000), nil},
		{"a CRLF pair counts as one character", "a" + strings.Repeat("\r\na", 499), "a" + strings.Repeat("\na", 499), nil},
		{"trailing whitespace does not count", strings.Repeat("a", 1000) + "   ", strings.Repeat("a", 1000), nil},
		{"markup is plain text and kept as written", "<b>Acme</b> & co", "<b>Acme</b> & co", nil},
		{"1,001 characters are too long", strings.Repeat("a", 1001), "", errAboutTooLong},
		{"a bell is a control character", "bell\a", "", errAboutCharacters},
		{"a lone CR is a control character", "lone\rCR", "", errAboutCharacters},
		{"an escape sequence is not allowed", "esc\x1b[31m", "", errAboutCharacters},
		{"the text must be valid UTF-8", "about\xff", "", errNotUTF8},
	} {
		t.Run(tc.rule, func(t *testing.T) {
			got, err := checkAboutText(tc.in)
			assert.ErrorIs(t, err, tc.err)
			if tc.err == nil {
				assert.NoError(t, err)
			}
			assert.Equal(t, tc.want, got)
		})
	}
}

// We spell out code points numerically so they appear in the test file; rune literals would not.
var hiddenFormatting = []rune{
	0x202A, 0x202B, 0x202C, 0x202D, 0x202E, // directional embedding and override controls
	0x2066, 0x2067, 0x2068, 0x2069, // isolated directional formatting runs
	0x200B, 0x2060, 0xFEFF, // invisible space/joiner glyphs and the byte-order mark
	0x2028, 0x2029, // separators for lines and paragraphs
	// The rest of category Cf, both ends of each range. Fixed code points, so the test does not
	// depend on the Unicode tables of the Go release.
	0x2061, 0x2064, // invisible operators
	0x206A, 0x206F, // deprecated format characters
	0xFFF9, 0xFFFB, // interlinear annotation characters
	0x180E,                    // Mongolian vowel separator
	0xE0001, 0xE0020, 0xE007F, // language tag and the tag characters
	0x0600, 0x06DD, // visible Arabic number sign and end of ayah, refused with the rest of Cf
}

func TestHiddenFormattingIsRefused(t *testing.T) {
	for _, r := range hiddenFormatting {
		c := string(r)
		t.Run(fmt.Sprintf("U+%04X", r), func(t *testing.T) {
			_, err := checkName("Acme" + c + "Cloud")
			assert.ErrorIs(t, err, errNameCharacters, "inside a name")
			_, err = checkName(c)
			assert.ErrorIs(t, err, errNameCharacters, "a name of only this character is refused")
			_, err = checkName(" " + c + " " + c)
			assert.ErrorIs(t, err, errNameCharacters, "a name of only this character and spaces is refused")
			_, err = checkAboutText("Line one" + c + "Line two")
			assert.ErrorIs(t, err, errAboutCharacters, "inside the About text")
			_, err = checkAboutText(c + "Line one")
			assert.ErrorIs(t, err, errAboutCharacters, "at the start of the About text")
			_, err = checkAboutText("Line one" + c)
			assert.ErrorIs(t, err, errAboutCharacters, "at the end of the About text, not trimmed away")
		})
	}
}

func TestTagFlagIsRefused(t *testing.T) {
	// The Scotland flag: a black flag, the tag characters "gbsct" and a cancel tag.
	scotland := string([]rune{0x1F3F4, 0xE0067, 0xE0062, 0xE0073, 0xE0063, 0xE0074, 0xE007F})
	_, err := checkName("Acme " + scotland)
	assert.ErrorIs(t, err, errNameCharacters)
	_, err = checkAboutText("Acme " + scotland)
	assert.ErrorIs(t, err, errAboutCharacters)
}

func TestScriptCharactersAreAllowed(t *testing.T) {
	const (
		zwnj       = 0x200C
		zwj        = 0x200D
		softHyphen = 0x00AD
		lrm        = 0x200E
		rlm        = 0x200F
		alm        = 0x061C
	)
	for _, tc := range []struct {
		rule string
		in   string
	}{
		{"a zero width non-joiner, as in Persian", "می" + string(rune(zwnj)) + "خواهم"},
		{"a zero width joiner, as in an emoji sequence", "Acme 👩" + string(rune(zwj)) + "💻"},
		{"a soft hyphen", "Acme" + string(rune(softHyphen)) + "Cloud"},
		{"a right-to-left name with a right-to-left mark", "אקמי" + string(rune(rlm)) + " AI"},
		{"a left-to-right mark", "Acme" + string(rune(lrm)) + " AI"},
		{"an Arabic letter mark", "أكمي" + string(rune(alm)) + " AI"},
		{"a regional-indicator flag", "Acme " + string([]rune{0x1F1EF, 0x1F1F5})},
		{"an emoji with variation selector-16", "Acme " + string([]rune{0x2764, 0xFE0F})},
	} {
		t.Run(tc.rule, func(t *testing.T) {
			name, err := checkName(tc.in)
			assert.NoError(t, err)
			assert.Equal(t, tc.in, name)
			about, err := checkAboutText(tc.in)
			assert.NoError(t, err)
			assert.Equal(t, tc.in, about)
		})
	}
}
