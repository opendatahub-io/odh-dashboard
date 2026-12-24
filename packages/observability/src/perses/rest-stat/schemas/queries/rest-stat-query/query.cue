package model

import "strings"

kind: "RestStatQuery"
spec: close({
	// Same-origin Perses proxy path, including the upstream endpoint.
	path:    strings.MinRunes(1) & =~"^/proxy/"
	method?: "GET" | "POST" | *"GET"
	// Query parameters. range=custom receives from/to from the Perses time range.
	query?: {
		[string]: string
	}
	// JSON template for POST requests; variables are interpolated into string values and keys.
	body?: string

	// JSONata expression returning a number or an array of numbers.
	value?: string
	// Alias used by the original RestStatQuery POC.
	jsonataExpression?: string
	// JSONata expression returning a label map or an array of label maps.
	labels?: string
	// Series name used when no labels expression is supplied.
	name?: string
	// Alias used by the original RestStatQuery POC.
	seriesName?: string
	unit?:       "bu" | "percent" | "count"
	emptyText?:  string | *"no data"
	// Internal sentinel used by the default branch below.
	schemaOnly?: string
}) & (matchN(>=1, [
	// The required-field marker (!) does not match the optional declaration
	// above, so these patterns only match when the expression is present.
	{value!: strings.MinRunes(1)},
	{jsonataExpression!: strings.MinRunes(1)},
]) | *{
	// Perses requires the schema value itself to be valid. This default
	// branch provides that, while the required sentinel makes concrete
	// instances that omit both expressions fail validation.
	value?:             null
	jsonataExpression?: null
	schemaOnly:         string
})
