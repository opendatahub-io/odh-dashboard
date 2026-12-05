package handlers

import (
	"context"
	"sync/atomic"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// openShiftMcpServerCatalogName is the catalog name of the MCP server for Red Hat OpenShift.
// Names never decide whether a gateway is required; tests use it to show that.
const openShiftMcpServerCatalogName = "com.redhat/openshift-mcp-server"

type countingOperatorReader struct {
	obj   *unstructured.Unstructured
	err   error
	calls atomic.Int32
}

func (r *countingOperatorReader) Get(context.Context) (*unstructured.Unstructured, error) {
	r.calls.Add(1)
	if r.err != nil {
		return nil, r.err
	}
	return r.obj.DeepCopy(), nil
}
