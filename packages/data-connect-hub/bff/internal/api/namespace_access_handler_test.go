package api

import "testing"

func TestToRepositoryAccessChecks(t *testing.T) {
	checks, err := toRepositoryAccessChecks(NamespaceAccessRequest{Checks: []NamespaceAccessCheck{
		{Verb: " create ", Group: "dataconnecthub.opendatahub.io", Resource: "data-connections"},
		{Verb: "get", Group: "dataconnecthub.opendatahub.io", Resource: "data-connection-types"},
	}})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(checks) != 2 || checks[0].Verb != "create" || checks[1].Resource != "data-connection-types" {
		t.Fatalf("unexpected checks: %+v", checks)
	}
}

func TestToRepositoryAccessChecksRejectsInvalidRequests(t *testing.T) {
	testCases := map[string]NamespaceAccessRequest{
		"no checks":       {},
		"too many checks": {Checks: make([]NamespaceAccessCheck, maxNamespaceAccessChecks+1)},
		"unsupported verb": {Checks: []NamespaceAccessCheck{
			{Verb: "watch", Group: "dataconnecthub.opendatahub.io", Resource: "data-connections"},
		}},
		"missing group": {Checks: []NamespaceAccessCheck{
			{Verb: "get", Resource: "data-connections"},
		}},
		"missing resource": {Checks: []NamespaceAccessCheck{
			{Verb: "get", Group: "dataconnecthub.opendatahub.io"},
		}},
	}
	for name, request := range testCases {
		t.Run(name, func(t *testing.T) {
			if _, err := toRepositoryAccessChecks(request); err == nil {
				t.Fatal("expected validation error")
			}
		})
	}
}
