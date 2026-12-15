package repositories

import (
	"sync"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestConnectionTypeWarningsDeduplicatesSetsWithinScope(t *testing.T) {
	var warnings ConnectionTypeWarnings
	for _, tc := range []struct {
		scope   string
		indices []int
		want    bool
	}{
		{"https://dch-a\x00tenant-a", []int{1, 2}, true},
		{"https://dch-a\x00tenant-a", []int{1, 2}, false},
		{"https://dch-a\x00tenant-a", []int{1, 3}, true},
		{"https://dch-a\x00tenant-a", []int{1, 2}, false},
		{"https://dch-a\x00tenant-b", []int{1, 2}, true},
		{"https://dch-b\x00tenant-a", []int{1, 2}, true},
	} {
		require.Equal(t, tc.want, warnings.shouldLog(tc.scope, tc.indices), "%q %v", tc.scope, tc.indices)
	}
}

func TestConnectionTypeWarningsDeduplicatesConcurrentPolls(t *testing.T) {
	var warnings ConnectionTypeWarnings
	var emitted atomic.Int32
	var workers sync.WaitGroup
	for range 20 {
		workers.Go(func() {
			if warnings.shouldLog("tenant-a", []int{1, 2}) {
				emitted.Add(1)
			}
		})
	}
	workers.Wait()
	require.Equal(t, int32(1), emitted.Load())
}
