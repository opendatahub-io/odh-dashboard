package branding

import (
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
		{"an empty name is empty", "", "", errNameEmpty},
		{"a blank name is empty", " \t ", "", errNameEmpty},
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

// Error copy is fixed contract surface; altering those strings should cause this test to fail.
func TestRefusalTextsWordForWord(t *testing.T) {
	for err, want := range map[error]string{
		errNameEmpty:       "must not be empty",
		errNameTooLong:     "must be at most 64 characters",
		errNameCharacters:  "must not contain <, > or control characters",
		errAboutTooLong:    "must be at most 1,000 characters",
		errAboutCharacters: "must not contain control characters other than newline and tab",
		errNotUTF8:         "must be valid UTF-8 text",
	} {
		assert.Equal(t, want, err.Error())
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
