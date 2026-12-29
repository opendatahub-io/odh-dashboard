package api

import (
	"context"
	"net"
	"testing"
	"time"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestDialFirstReachableUsesLaterAddressWhenFirstBlocks(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	t.Cleanup(func() { _ = ln.Close() })
	go func() {
		for {
			conn, acceptErr := ln.Accept()
			if acceptErr != nil {
				return
			}
			_ = conn.Close()
		}
	}()

	_, port, err := net.SplitHostPort(ln.Addr().String())
	require.NoError(t, err)

	ctx, cancel := context.WithTimeout(t.Context(), 8*time.Second)
	defer cancel()

	var dialed []string
	started := time.Now()
	conn, err := dialFirstReachable(ctx, "tcp", port, []net.IPAddr{
		{IP: net.ParseIP("192.0.2.1")},
		{IP: net.ParseIP("127.0.0.1")},
	}, func(dialCtx context.Context, network, address string) (net.Conn, error) {
		dialed = append(dialed, address)
		host, _, splitErr := net.SplitHostPort(address)
		if splitErr != nil {
			return nil, splitErr
		}
		if host == "192.0.2.1" {
			<-dialCtx.Done()
			return nil, dialCtx.Err()
		}
		return (&net.Dialer{}).DialContext(dialCtx, network, address)
	})
	require.NoError(t, err)
	_ = conn.Close()

	assert.Equal(t, []string{
		net.JoinHostPort("192.0.2.1", port),
		net.JoinHostPort("127.0.0.1", port),
	}, dialed)
	assert.Less(t, time.Since(started), 5*time.Second)
}

func TestAddressDialBudgetReservesTimeForLaterAddresses(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()

	assert.Equal(t, blackholeDialTimeout, addressDialBudget(ctx, 2))
	assert.Greater(t, addressDialBudget(ctx, 1), blackholeDialTimeout)
}

func TestNewTLSHTTPClientBoundsTheProbe(t *testing.T) {
	client := newTLSHTTPClient(nil, false)
	assert.Equal(t, probeTimeout, client.Timeout)
}
