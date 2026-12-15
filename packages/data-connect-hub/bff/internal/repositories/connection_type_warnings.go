package repositories

import (
	"crypto/sha256"
	"fmt"
	"sync"

	"k8s.io/utils/lru"
)

// ConnectionTypeWarnings suppresses repeated summaries across request-scoped
// repositories. Its zero value is ready to use. Old sets may warn again after
// eviction; the cache retains at most 1024 upstream/tenant/index combinations.
type ConnectionTypeWarnings struct {
	mu   sync.Mutex
	seen *lru.Cache
}

func (w *ConnectionTypeWarnings) shouldLog(scope string, indices []int) bool {
	key := sha256.Sum256([]byte(fmt.Sprintf("%s:%v", scope, indices)))
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.seen == nil {
		w.seen = lru.New(1024)
	}
	if _, found := w.seen.Get(key); found {
		return false
	}
	w.seen.Add(key, struct{}{})
	return true
}
