package branding

import (
	"go/parser"
	"go/token"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Rule logic alone occupies this package, which keeps review free of Kubernetes, HTTP, and logging
// concerns. Every non-test source file sticks to standard-library imports and never pulls in net or
// log packages.
func TestPackageImportsNoKubernetesHTTPOrLogging(t *testing.T) {
	files, err := filepath.Glob("*.go")
	require.NoError(t, err)
	checked := 0
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		f, err := parser.ParseFile(token.NewFileSet(), file, nil, parser.ImportsOnly)
		require.NoError(t, err)
		for _, spec := range f.Imports {
			imp, err := strconv.Unquote(spec.Path.Value)
			require.NoError(t, err)
			first, _, _ := strings.Cut(imp, "/")
			assert.NotContains(t, first, ".", "%s imports %s, which is not in the standard library", file, imp)
			for _, banned := range []string{"net", "log"} {
				assert.False(t, imp == banned || strings.HasPrefix(imp, banned+"/"), "%s imports %s", file, imp)
			}
		}
		checked++
	}
	assert.Positive(t, checked)
}
