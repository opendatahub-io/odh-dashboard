package helper

import (
	"bufio"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"math"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

// ErrCSVValidation is returned when a file fails CSV schema inference validation
// (empty file, no columns, too few rows, invalid encoding).
var ErrCSVValidation = errors.New("CSV validation error")

// ErrCSVSampleLimit distinguishes a bounded sample overflow from invalid CSV content.
var ErrCSVSampleLimit = fmt.Errorf("%w: could not sample 100 complete data rows within 1 MiB", ErrCSVValidation)

// ColumnSchema represents a column with its name and inferred type.
type ColumnSchema struct {
	Name        string        `json:"name"`
	Type        string        `json:"type"`
	TaskType    string        `json:"task_type"`
	UniqueCount int           `json:"unique_count"`
	Values      []interface{} `json:"values,omitempty"`
}

// CSVSchemaResult contains the schema inference result with parsing metadata.
type CSVSchemaResult struct {
	Columns       []ColumnSchema `json:"columns"`
	ParseWarnings int            `json:"parse_warnings"`
	SampleRows    [][]string     `json:"sample_rows"`
	SampleSize    int            `json:"sample_size"`
	ETag          string         `json:"etag,omitempty"`
}

// maxBinaryUniqueValues is the maximum number of distinct values for a column
// to be classified as binary.
const maxBinaryUniqueValues = 2

// maxMulticlassUniqueValues is the threshold for unique value analysis. It controls both
// task type inference (>maxMulticlassUniqueValues numerical values → regression) and the
// values array in the schema response (omitted when exceeded).
const maxMulticlassUniqueValues = 10

// minDataRowsRequired is the minimum number of data rows (excluding header) required
// for schema inference.
const minDataRowsRequired = 100

// csvSchemaReadErrorTracker preserves transfer failures that encoding/csv may replace
// with a parse error, such as a quoted field ending in an interrupted CRLF.
type csvSchemaReadErrorTracker struct {
	io.Reader
	err error
}

func (r *csvSchemaReadErrorTracker) Read(p []byte) (int, error) {
	n, err := r.Reader.Read(p)
	if r.err == nil && err != nil && !errors.Is(err, io.EOF) {
		r.err = err
	}
	return n, err
}

// InferCSVSchema reads CSV data from r row by row, collecting exactly minDataRowsRequired
// data rows (or as many as are available) before inferring column types and task types.
//
// Reading stops as soon as minDataRowsRequired rows are collected — callers using a range
// request or io.LimitReader benefit from early connection close after only the rows needed
// have been transferred.
//
// Returns an error if the file has fewer than minDataRowsRequired data rows or is not
// valid UTF-8 CSV.
func InferCSVSchema(r io.Reader) (CSVSchemaResult, error) {
	source := &csvSchemaReadErrorTracker{Reader: r}
	input := bufio.NewReader(source)
	// Remove a UTF-8 BOM before CSV parsing, including before a quoted first header.
	prefix, err := input.Peek(3)
	if err != nil && !errors.Is(err, io.EOF) {
		return CSVSchemaResult{}, fmt.Errorf("error reading CSV header: %w", err)
	}
	if string(prefix) == "\xef\xbb\xbf" {
		_, _ = input.Discard(3)
	}
	reader := csv.NewReader(input)
	reader.TrimLeadingSpace = true

	header, err := reader.Read()
	if err != nil {
		if source.err != nil {
			return CSVSchemaResult{}, fmt.Errorf("error reading CSV header: %w", source.err)
		}
		if err == io.EOF {
			return CSVSchemaResult{}, fmt.Errorf("%w: file is empty", ErrCSVValidation)
		}
		if errors.Is(err, csv.ErrBareQuote) || errors.Is(err, csv.ErrQuote) {
			return CSVSchemaResult{}, fmt.Errorf("%w: error reading CSV header: %w", ErrCSVValidation, err)
		}
		return CSVSchemaResult{}, fmt.Errorf("error reading CSV header: %w", err)
	}
	for i := range header {
		header[i] = strings.TrimSpace(header[i])
	}
	if len(header) == 0 {
		return CSVSchemaResult{}, fmt.Errorf("%w: file has no columns in header", ErrCSVValidation)
	}
	if err := validateUTF8Fields(header); err != nil {
		return CSVSchemaResult{}, err
	}

	var dataRows [][]string
	parseWarnings := 0
	for len(dataRows) < minDataRowsRequired {
		row, err := reader.Read()
		if err != nil && source.err != nil {
			return CSVSchemaResult{}, fmt.Errorf("error reading CSV record: %w", source.err)
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			var parseError *csv.ParseError
			if !errors.As(err, &parseError) {
				return CSVSchemaResult{}, fmt.Errorf("error reading CSV record: %w", err)
			}
			if utf8Err := validateUTF8Fields(row); utf8Err != nil {
				return CSVSchemaResult{}, utf8Err
			}
			parseWarnings++
			continue
		}
		if utf8Err := validateUTF8Fields(row); utf8Err != nil {
			return CSVSchemaResult{}, utf8Err
		}
		dataRows = append(dataRows, row)
	}

	if len(dataRows) < minDataRowsRequired {
		return CSVSchemaResult{}, fmt.Errorf(
			"%w: file must contain at least %d data rows (excluding header), found %d",
			ErrCSVValidation, minDataRowsRequired, len(dataRows))
	}

	columnSchemas := make([]ColumnSchema, len(header))
	for i, colName := range header {
		uniqueValues := collectUniqueRawValues(dataRows, i)
		taskType := inferTaskType(uniqueValues)
		columnSchemas[i] = ColumnSchema{
			Name:        colName,
			Type:        inferColumnType(dataRows, i),
			TaskType:    taskType,
			UniqueCount: len(uniqueValues),
		}
		if taskType == "binary" || (taskType == "multiclass" && len(uniqueValues) <= maxMulticlassUniqueValues) {
			columnSchemas[i].Values = toTypedValues(uniqueValues)
		}
	}

	return CSVSchemaResult{
		Columns:       columnSchemas,
		ParseWarnings: parseWarnings,
		SampleRows:    dataRows,
		SampleSize:    len(dataRows),
	}, nil
}

func validateUTF8Fields(fields []string) error {
	for _, field := range fields {
		if !utf8.ValidString(field) {
			return fmt.Errorf(
				"%w: file does not appear to be a valid text/CSV file (invalid UTF-8)",
				ErrCSVValidation,
			)
		}
	}
	return nil
}

// inferColumnType scans a column's values to determine its type.
// Type inference priority (highest to lowest): bool → timestamp → integer → double → string.
// IMPORTANT: Boolean detection includes "0" and "1" as boolean values (see looksLikeBoolean).
// This means a column containing only 0/1 values will be classified as bool, not integer,
// which changes task_type inference from regression to binary.
func inferColumnType(rows [][]string, colIndex int) string {
	if len(rows) == 0 {
		return "string"
	}

	currentType := "bool"

	for _, row := range rows {
		if colIndex >= len(row) || strings.TrimSpace(row[colIndex]) == "" {
			continue
		}

		value := strings.TrimSpace(row[colIndex])

		switch currentType {
		case "bool":
			if looksLikeBoolean(value) {
				continue
			}
			currentType = "timestamp"
			fallthrough
		case "timestamp":
			if looksLikeTimestamp(value) {
				continue
			}
			currentType = "integer"
			fallthrough
		case "integer":
			if looksLikeInteger(value) {
				continue
			}
			currentType = "double"
			fallthrough
		case "double":
			if looksLikeDouble(value) {
				continue
			}
			currentType = "string"
		}

		if currentType == "string" {
			break
		}
	}

	return currentType
}

func parseFiniteFloat(s string) (float64, error) {
	v, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return 0, err
	}
	if math.IsNaN(v) || math.IsInf(v, 0) {
		return 0, fmt.Errorf("non-finite float: %s", s)
	}
	return v, nil
}

func looksLikeDouble(s string) bool {
	_, err := parseFiniteFloat(s)
	return err == nil
}

func looksLikeInteger(s string) bool {
	f, err := parseFiniteFloat(s)
	if err != nil {
		return false
	}
	return f == float64(int64(f)) && !strings.Contains(s, ".")
}

func looksLikeTimestamp(s string) bool {
	formats := []string{
		time.RFC3339,
		"2006-01-02T15:04:05",
		"2006-01-02 15:04:05",
		"2006-01-02",
		"01/02/2006",
		"02/01/2006",
		"01-02-2006",
		"02-01-2006",
		"2006/01/02",
		"2006-01-02T15:04:05.999999Z",
		time.RFC1123,
		time.RFC822,
	}

	for _, format := range formats {
		if _, err := time.Parse(format, s); err == nil {
			return true
		}
	}

	return false
}

func looksLikeBoolean(s string) bool {
	lower := strings.ToLower(s)
	for _, bv := range []string{"true", "false", "t", "f", "yes", "no", "y", "n", "1", "0"} {
		if lower == bv {
			return true
		}
	}
	return false
}

// collectUniqueRawValues returns distinct non-empty trimmed strings for a column,
// preserving insertion order. Numeric strings are normalized for dedup.
func collectUniqueRawValues(rows [][]string, colIndex int) []string {
	seen := make(map[string]bool)
	var ordered []string

	for _, row := range rows {
		if colIndex >= len(row) || strings.TrimSpace(row[colIndex]) == "" {
			continue
		}
		value := strings.TrimSpace(row[colIndex])
		key := value
		if num, err := parseFiniteFloat(value); err == nil {
			key = strconv.FormatFloat(num, 'g', -1, 64)
		}
		if !seen[key] {
			seen[key] = true
			ordered = append(ordered, value)
		}
	}

	return ordered
}

// toTypedValues converts raw string values to typed representations (int64, float64, or string).
func toTypedValues(rawValues []string) []interface{} {
	result := make([]interface{}, 0, len(rawValues))
	for _, value := range rawValues {
		if num, err := parseFiniteFloat(value); err == nil {
			if num == math.Floor(num) && num >= math.MinInt64 && num <= math.MaxInt64 {
				result = append(result, int64(num))
			} else {
				result = append(result, num)
			}
		} else {
			result = append(result, value)
		}
	}
	return result
}

func inferTaskType(uniqueValues []string) string {
	uniqueCount := len(uniqueValues)
	allNumerical := true
	for _, value := range uniqueValues {
		if _, err := parseFiniteFloat(value); err != nil {
			allNumerical = false
			break
		}
	}

	if uniqueCount > maxMulticlassUniqueValues && allNumerical {
		return "regression"
	}
	if uniqueCount > maxBinaryUniqueValues {
		return "multiclass"
	}
	return "binary"
}
