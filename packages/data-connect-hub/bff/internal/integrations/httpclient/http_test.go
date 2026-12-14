package integrations

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/http/httptrace"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestNewHTTPClientWithTransportReusesSharedTransport(t *testing.T) {
	shared := NewSharedHTTPTransport(false, nil)
	first, err := NewHTTPClientWithTransport(slog.Default(), "", "https://example.com", nil, false, nil, shared)
	require.NoError(t, err)
	second, err := NewHTTPClientWithTransport(slog.Default(), "", "https://example.com", nil, false, nil, shared)
	require.NoError(t, err)

	require.Same(t, shared, first.(*HTTPClient).client.Transport)
	require.Same(t, shared, second.(*HTTPClient).client.Transport)
}

func TestConnectionTraceRecordsObtainedConnection(t *testing.T) {
	var connected atomic.Bool
	trace := connectionTrace(&connected)

	require.False(t, connected.Load())
	trace.GotConn(httptrace.GotConnInfo{})
	require.True(t, connected.Load())
}

func TestPATCHReportsNoConnectionOnDialFailure(t *testing.T) {
	transport := &http.Transport{
		DialContext: func(context.Context, string, string) (net.Conn, error) {
			return nil, errors.New("dial refused")
		},
	}
	client, err := NewHTTPClientWithTransport(slog.Default(), "", "http://example.invalid", nil, false, nil, transport)
	require.NoError(t, err)

	_, err = client.PATCH("/api/v1alpha1/data/connections/x", strings.NewReader(`{}`))

	var transportErr *TransportError
	require.ErrorAs(t, err, &transportErr)
	require.False(t, transportErr.Connected, "a dial failure must not be treated as sent")
}

func TestPATCHReportsConnectionAfterRequestSent(t *testing.T) {
	// Consume the request so the write completes, then drop the connection without
	// responding. The request was sent, so the failure must be reported as after a
	// connection was obtained (ambiguous), even though no response arrived.
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.ReadAll(r.Body)
		if hijacker, ok := w.(http.Hijacker); ok {
			if conn, _, hijackErr := hijacker.Hijack(); hijackErr == nil {
				_ = conn.Close()
			}
		}
	}))
	defer server.Close()

	client, err := NewHTTPClient(slog.Default(), "", server.URL, nil, false, nil)
	require.NoError(t, err)

	_, err = client.PATCH("/api/v1alpha1/data/connections/x", strings.NewReader(`{}`))

	var transportErr *TransportError
	require.ErrorAs(t, err, &transportErr)
	require.True(t, transportErr.Connected, "a sent request must be treated as ambiguous")
}

func TestPATCHPreservesStatusWhenErrorBodyCannotBeRead(t *testing.T) {
	// A definitive rejection whose body is truncated must still surface as an
	// HTTPError with the upstream status, not an ambiguous read error.
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		hijacker, ok := w.(http.Hijacker)
		if !ok {
			return
		}
		conn, buf, err := hijacker.Hijack()
		if err != nil {
			return
		}
		_, _ = buf.WriteString("HTTP/1.1 400 Bad Request\nContent-Type: application/json\r\nContent-Length: 1024\r\n\r\n{\"error\":")
		_ = buf.Flush()
		_ = conn.Close()
	}))
	defer server.Close()

	client, err := NewHTTPClient(slog.Default(), "", server.URL, nil, false, nil)
	require.NoError(t, err)

	_, err = client.PATCH("/api/v1alpha1/data/connections/x", strings.NewReader(`{}`))

	var httpErr *HTTPError
	require.ErrorAs(t, err, &httpErr)
	require.Equal(t, http.StatusBadRequest, httpErr.StatusCode)
}

func TestReadResponseBodyAcceptsMaximumSize(t *testing.T) {
	body, err := readResponseBody(strings.NewReader(strings.Repeat("a", maxResponseBodySize)))

	require.NoError(t, err)
	require.Len(t, body, maxResponseBodySize)
}

func TestReadResponseBodyRejectsOversizedBody(t *testing.T) {
	body, err := readResponseBody(strings.NewReader(strings.Repeat("a", maxResponseBodySize+1)))

	require.Error(t, err)
	require.Nil(t, body)
	require.ErrorContains(t, err, "response body exceeds maximum size")
}

func TestNewHTTPErrorDoesNotExposeRawResponseBody(t *testing.T) {
	err := newHTTPError(502, []byte("internal upstream details"))

	var httpErr *HTTPError
	require.ErrorAs(t, err, &httpErr)
	require.Equal(t, "502", httpErr.Code)
	require.Equal(t, "upstream service returned an error", httpErr.Message)
}

func TestHTTPClientRejectsRedirects(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(writer http.ResponseWriter, request *http.Request) {
		http.Redirect(writer, request, "/redirected", http.StatusFound)
	}))
	defer server.Close()

	client, err := NewHTTPClient(slog.Default(), "", server.URL, nil, false, nil)
	require.NoError(t, err)
	_, err = client.GET("/")

	require.ErrorContains(t, err, "redirects are not allowed")
}
