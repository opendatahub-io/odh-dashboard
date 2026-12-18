package repofile

import (
	"os"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestPathFindsARepositoryFile(t *testing.T) {
	path := Path(t, "distributions/core-bff/bff/go.mod")

	raw, err := os.ReadFile(path)
	require.NoError(t, err)
	assert.Contains(t, string(raw), "module github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff")
}

func TestFindRootOutsideTheRepository(t *testing.T) {
	start := t.TempDir()

	_, err := findRoot(start)

	require.Error(t, err)
	assert.Contains(t, err.Error(), start)
}
