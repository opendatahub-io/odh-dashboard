package s3

import (
	"context"
	"errors"
	"fmt"
	"io"
	"strings"
	"testing"
)

func TestCountCSVRows(t *testing.T) {
	for _, tc := range []struct {
		name string
		csv  string
		want int64
	}{
		{name: "empty"},
		{name: "header only", csv: "name,value\n"},
		{name: "quoted CRLF header", csv: "\"name\"\r\nvalue\r\n", want: 1},
		{name: "no trailing newline", csv: "name,value\na,1", want: 1},
		{name: "beyond schema sample", csv: "name,value\n" + strings.Repeat("a,1\n", 144), want: 144},
		{name: "quoted multiline and commas", csv: "name,value\n\"a,b\",1\n\"two\nlines\",2\n", want: 2},
		{name: "quoted multiline at EOF", csv: "name,value\n\"two\nlines\",\"a\"\"b\"", want: 1},
		{name: "blank lines and CRLF", csv: "name,value\r\n\r\na,1\r\n\r\nb,2\r\n", want: 2},
		{name: "many blank lines", csv: strings.Repeat("\n", int(maxCSVRecordBytes)+1)},
		{name: "different field counts", csv: "name,value\na\nb,1,2\n", want: 2},
	} {
		t.Run(tc.name, func(t *testing.T) {
			got, err := CountCSVRows(context.Background(), strings.NewReader(tc.csv))
			if err != nil || got != tc.want {
				t.Fatalf("CountCSVRows() = %d, %v; want %d, nil", got, err, tc.want)
			}
		})
	}
}

func TestCountCSVRows_UTF8BOM(t *testing.T) {
	for _, prefix := range []string{"", "\ufeff"} {
		for _, header := range []string{"id,value", "\"id\",value"} {
			t.Run(fmt.Sprintf("prefix %q header %q", prefix, header), func(t *testing.T) {
				input := prefix + header + "\n" + strings.Repeat("123,value\n", 100)
				count, err := CountCSVRows(context.Background(), strings.NewReader(input))
				if err != nil || count != 100 {
					t.Fatalf("expected 100 rows with optional leading BOM, got %d, %v", count, err)
				}
			})
		}
	}
}

func TestCountCSVRows_InvalidQuotes(t *testing.T) {
	for _, record := range []string{"\"unterminated", "\"two\nlines\n", "bare\"quote,2\n", "\"name\"\rx"} {
		t.Run(record, func(t *testing.T) {
			count, err := CountCSVRows(context.Background(), strings.NewReader("name,value\nvalid,1\n"+record))
			if count != 0 || !errors.Is(err, ErrInvalidCSV) {
				t.Fatalf("expected invalid CSV without a partial count, got %d, %v", count, err)
			}
		})
	}
}

type failingCSVReader struct{}

func (failingCSVReader) Read([]byte) (int, error) { return 0, io.ErrUnexpectedEOF }

func TestCountCSVRows_ReadFailure(t *testing.T) {
	input := io.MultiReader(strings.NewReader("name,value\na,1\n"), failingCSVReader{})
	count, err := CountCSVRows(context.Background(), input)
	if !errors.Is(err, io.ErrUnexpectedEOF) || count != 0 {
		t.Fatalf("expected transfer error without a partial count, got %d, %v", count, err)
	}
}

type oneShotFailingCSVReader struct{ failed bool }

func (r *oneShotFailingCSVReader) Read([]byte) (int, error) {
	if r.failed {
		return 0, io.EOF
	}
	r.failed = true
	return 0, io.ErrUnexpectedEOF
}

func TestCountCSVRows_OneShotReadFailure(t *testing.T) {
	for _, prefix := range []string{"", "i", "id", "\xef", "\xef\xbb", "\ufeff", "\"name\"\r", "name\nrow\n", "name\nrow\n\r", "name\n\"value\"\r"} {
		t.Run(fmt.Sprintf("prefix %q", prefix), func(t *testing.T) {
			input := io.MultiReader(strings.NewReader(prefix), &oneShotFailingCSVReader{})
			count, err := CountCSVRows(context.Background(), input)
			if count != 0 || !errors.Is(err, io.ErrUnexpectedEOF) {
				t.Fatalf("expected transfer error without a partial count, got %d, %v", count, err)
			}
		})
	}
}

func TestCountCSVRows_Cancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err := CountCSVRows(ctx, strings.NewReader("name,value\na,1\n"))
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected cancellation, got %v", err)
	}
}

func TestCountCSVRows_RecordLimit(t *testing.T) {
	for _, tc := range []struct {
		name string
		csv  string
	}{
		{name: "single line", csv: strings.Repeat("a", int(maxCSVRecordBytes)) + "\n"},
		{name: "multiline", csv: "\"" + strings.Repeat("a\n", int(maxCSVRecordBytes/2)) + "\"\n"},
		{name: "quoted blank lines", csv: "\"" + strings.Repeat("\n", int(maxCSVRecordBytes)) + "\"\n"},
		{name: "unterminated multiline", csv: "\"" + strings.Repeat("a\n", int(maxCSVRecordBytes/2))},
	} {
		t.Run(tc.name, func(t *testing.T) {
			// An ordinary prefix exercises buffered read-ahead and ensures a partial
			// count is never returned when an oversized record appears later.
			input := "name\n" + strings.Repeat("small\n", 100) + tc.csv
			count, err := CountCSVRows(context.Background(), strings.NewReader(input))
			if count != 0 || !errors.Is(err, ErrInvalidCSV) || !strings.Contains(err.Error(), "records up to 1 MiB") {
				t.Fatalf("expected a record-limit error without a partial count, got %d, %v", count, err)
			}
		})
	}
}

func TestCountCSVRows_RecordAtLimit(t *testing.T) {
	input := "name\nshort\n" + strings.Repeat("a", int(maxCSVRecordBytes)-1) + "\nlast\n"
	count, err := CountCSVRows(context.Background(), strings.NewReader(input))
	if err != nil || count != 3 {
		t.Fatalf("expected three rows including a record at the limit, got %d, %v", count, err)
	}
}

func TestCountCSVRows_RecordAtLimitAfterBlankLines(t *testing.T) {
	for _, blank := range []string{"\n", "\r\n"} {
		t.Run(fmt.Sprintf("blank %q", blank), func(t *testing.T) {
			input := "name\n" + blank + strings.Repeat("a", int(maxCSVRecordBytes)-1) + "\n"
			count, err := CountCSVRows(context.Background(), strings.NewReader(input))
			if err != nil || count != 1 {
				t.Fatalf("expected one row at the record limit after a blank line, got %d, %v", count, err)
			}
		})
	}
}

func TestCountCSVRows_FileLimit(t *testing.T) {
	row := strings.Repeat("a", 1023) + "\n"
	input := strings.Repeat(row, int(MaxCSVRowCountBytes/1024))
	t.Run("exact limit", func(t *testing.T) {
		count, err := CountCSVRows(context.Background(), strings.NewReader(input))
		if err != nil || count != MaxCSVRowCountBytes/1024-1 {
			t.Fatalf("expected a complete count at the file limit, got %d, %v", count, err)
		}
	})
	t.Run("BOM counts toward file limit", func(t *testing.T) {
		count, err := CountCSVRows(context.Background(), io.MultiReader(strings.NewReader("\ufeff"), strings.NewReader(input)))
		if count != 0 || !errors.Is(err, ErrInvalidCSV) || !strings.Contains(err.Error(), "files up to 32 MiB") {
			t.Fatalf("expected BOM bytes to count toward the file limit, got %d, %v", count, err)
		}
	})

	t.Run("over limit", func(t *testing.T) {
		count, err := CountCSVRows(context.Background(), io.MultiReader(strings.NewReader(input), strings.NewReader("a")))
		if count != 0 || !errors.Is(err, ErrInvalidCSV) || !strings.Contains(err.Error(), "files up to 32 MiB") {
			t.Fatalf("expected a file-limit error without a partial count, got %d, %v", count, err)
		}
	})
}
