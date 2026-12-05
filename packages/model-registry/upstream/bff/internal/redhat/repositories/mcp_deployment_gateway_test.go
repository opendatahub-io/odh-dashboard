package repositories

import (
	"testing"

	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/client-go/dynamic"
	dynamicfake "k8s.io/client-go/dynamic/fake"
	k8stesting "k8s.io/client-go/testing"
)

const testMcpServerUID = types.UID("0f8e6f3a-1111-2222-3333-444455556666")

// newFakeMcpDeploymentRepo returns a repository backed by a fake dynamic client. The fake
// tracker ignores dry-run, so dry-run creates are answered without being stored.
func newFakeMcpDeploymentRepo(t *testing.T) (*McpDeploymentRepository, *dynamicfake.FakeDynamicClient) {
	t.Helper()
	dyn := dynamicfake.NewSimpleDynamicClientWithCustomListKinds(runtime.NewScheme(), map[schema.GroupVersionResource]string{
		mcpServerGVR:      "MCPServerList",
		configMapGVR:      "ConfigMapList",
		serviceAccountGVR: "ServiceAccountList",
	})
	dyn.PrependReactor("create", "*", func(action k8stesting.Action) (bool, runtime.Object, error) {
		create, ok := action.(k8stesting.CreateActionImpl)
		if ok && len(create.CreateOptions.DryRun) > 0 {
			return true, create.GetObject(), nil
		}
		if ok && action.GetResource() == mcpServerGVR {
			create.GetObject().(*unstructured.Unstructured).SetUID(testMcpServerUID)
		}
		return false, nil, nil
	})

	repo := NewMcpDeploymentRepository(nil)
	repo.dynamicClientFor = func(k8s.KubernetesClientInterface) (dynamic.Interface, error) { return dyn, nil }
	return repo, dyn
}

func createActions(dyn *dynamicfake.FakeDynamicClient) []string {
	var out []string
	for _, a := range dyn.Actions() {
		if a.GetVerb() != "create" && a.GetVerb() != "delete" && a.GetVerb() != "patch" {
			continue
		}
		entry := a.GetVerb() + " " + a.GetResource().Resource
		if create, ok := a.(k8stesting.CreateActionImpl); ok && len(create.CreateOptions.DryRun) > 0 {
			entry += " (dry run)"
		}
		out = append(out, entry)
	}
	return out
}
