// Package repofile finds files of this repository for tests, by repository path instead of a path
// relative to the test's package, so a test keeps working when its folder moves.
package repofile

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

// marker is the file that sits only at the repository root.
const marker = "pnpm-workspace.yaml"

// Path returns the absolute path of rel, a slash-separated path from the repository root, such as
// "frontend/src/index.html". The test fails when no repository root is found above the working
// directory.
func Path(t testing.TB, rel string) string {
	t.Helper()
	start, err := os.Getwd()
	if err != nil {
		t.Fatalf("repofile: working directory: %v", err)
	}
	root, err := findRoot(start)
	if err != nil {
		t.Fatalf("repofile: %v", err)
	}
	return filepath.Join(root, filepath.FromSlash(rel))
}

// findRoot walks up from start to the first directory that holds the marker file.
func findRoot(start string) (string, error) {
	for dir := start; ; {
		if _, err := os.Stat(filepath.Join(dir, marker)); err == nil {
			return dir, nil
		} else if !errors.Is(err, os.ErrNotExist) {
			return "", fmt.Errorf("checking %s for %s: %w", dir, marker, err)
		}
		parent := filepath.Dir(dir)
		if parent == dir {
			return "", fmt.Errorf("no %s found in %s or any directory above it", marker, start)
		}
		dir = parent
	}
}
