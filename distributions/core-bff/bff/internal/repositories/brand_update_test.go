package repositories

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/httpcontract"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	authv1 "k8s.io/api/authorization/v1"
	corev1 "k8s.io/api/core/v1"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
	kubefake "k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"
)

func storedBrandCM() *corev1.ConfigMap {
	return &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{
			Name: branding.ConfigMapName, Namespace: "dashboard-ns", ResourceVersion: "7",
			Labels:      map[string]string{"app.kubernetes.io/part-of": "dashboard"},
			Annotations: map[string]string{"other": "kept"},
		},
		Data: map[string]string{branding.KeyProductName: "Acme"},
	}
}

// brandWriteClients is a service-account clientset and a caller clientset over separate trackers,
// so a test sees which identity wrote.
func brandWriteClients(t *testing.T) (sa, caller *kubefake.Clientset, repo *BrandRepository) {
	t.Helper()
	sa = kubefake.NewSimpleClientset(storedBrandCM())
	caller = kubefake.NewSimpleClientset(storedBrandCM())
	repo = NewBrandRepository(sa, func(context.Context) (kubernetes.Interface, dynamic.Interface, error) {
		return caller, nil, nil
	}, "dashboard-ns")
	repo.now = func() time.Time { return time.Date(2026, 12, 16, 10, 30, 0, 0, time.FixedZone("EST", -5*3600)) }
	return sa, caller, repo
}

// Update writes with the caller's clientset only, as an update (never a create), with the
// settings API's field manager, the changed-at annotation in UTC, and the labels and other
// annotations as read.
func TestBrandRepositoryUpdate(t *testing.T) {
	sa, caller, repo := brandWriteClients(t)
	next := storedBrandCM()
	next.Data = map[string]string{branding.KeyProductName: "Other"}
	next.BinaryData = map[string][]byte{"favicon.ico": {0, 0, 1, 0, 1}}

	saved, err := repo.Update(context.Background(), next)
	require.NoError(t, err)
	assert.Equal(t, "Other", saved.Data[branding.KeyProductName])
	assert.Equal(t, []byte{0, 0, 1, 0, 1}, saved.BinaryData["favicon.ico"])
	assert.Equal(t, "2026-12-16T15:30:00Z", saved.Annotations[BrandChangedAtAnnotation])
	assert.Equal(t, "kept", saved.Annotations["other"])
	assert.Equal(t, "dashboard", saved.Labels["app.kubernetes.io/part-of"])
	assert.NotContains(t, next.Annotations, BrandChangedAtAnnotation, "the input is not changed")

	require.Len(t, caller.Actions(), 1)
	update, ok := caller.Actions()[0].(k8stesting.UpdateActionImpl)
	require.True(t, ok, "an update, not %T", caller.Actions()[0])
	assert.Equal(t, "dashboard-ns", update.GetNamespace())
	assert.Equal(t, BrandFieldManager, update.UpdateOptions.FieldManager)
	assert.Equal(t, "7", update.GetObject().(*corev1.ConfigMap).ResourceVersion, "the version that was read")
	assert.Empty(t, sa.Actions(), "nothing with the service account")
}

// The API server's refusals reach the caller as they are, so the handler can tell them apart.
func TestBrandRepositoryUpdateRefusals(t *testing.T) {
	gr := schema.GroupResource{Resource: "configmaps"}
	for name, tc := range map[string]struct {
		err  error
		is   func(error) bool
		what string
	}{
		"conflict":  {k8serrors.NewConflict(gr, branding.ConfigMapName, errors.New("moved")), k8serrors.IsConflict, "Conflict"},
		"not found": {k8serrors.NewNotFound(gr, branding.ConfigMapName), k8serrors.IsNotFound, "NotFound"},
		"forbidden": {k8serrors.NewForbidden(gr, branding.ConfigMapName, errors.New("no")), k8serrors.IsForbidden, "Forbidden"},
	} {
		t.Run(name, func(t *testing.T) {
			sa, caller, repo := brandWriteClients(t)
			caller.PrependReactor("update", "configmaps", func(k8stesting.Action) (bool, runtime.Object, error) {
				return true, nil, tc.err
			})
			_, err := repo.Update(context.Background(), storedBrandCM())
			require.Error(t, err)
			assert.True(t, tc.is(err), tc.what)
			assert.Empty(t, sa.Actions(), "no retry with the service account")
		})
	}
}

// CreateEmpty creates the brand ConfigMap with the service account only, with its name and
// namespace and nothing else; an existing one comes back as AlreadyExists.
func TestBrandRepositoryCreateEmpty(t *testing.T) {
	sa := kubefake.NewSimpleClientset()
	caller := kubefake.NewSimpleClientset()
	repo := NewBrandRepository(sa, func(context.Context) (kubernetes.Interface, dynamic.Interface, error) {
		return caller, nil, nil
	}, "dashboard-ns")

	created, err := repo.CreateEmpty(context.Background())
	require.NoError(t, err)
	assert.Equal(t, branding.ConfigMapName, created.Name)
	assert.Equal(t, "dashboard-ns", created.Namespace)
	require.Len(t, sa.Actions(), 1)
	create, ok := sa.Actions()[0].(k8stesting.CreateActionImpl)
	require.True(t, ok, "a create, not %T", sa.Actions()[0])
	assert.Equal(t, "dashboard-ns", create.GetNamespace())
	assert.Equal(t, &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: branding.ConfigMapName, Namespace: "dashboard-ns"}},
		create.GetObject(), "name and namespace only: no labels, annotations, owner reference or content")
	assert.Empty(t, caller.Actions(), "nothing with the caller's token")

	_, err = repo.CreateEmpty(context.Background())
	require.Error(t, err)
	assert.True(t, k8serrors.IsAlreadyExists(err), "the API server's answer reaches the handler: %v", err)

	_, err = NewBrandRepository(nil, nil, "ns").CreateEmpty(context.Background())
	require.Error(t, err)
}

// CallerMayUpdate sends one SelfSubjectAccessReview with the caller's clientset, for update on the
// brand ConfigMap by name in its namespace, and goes by status.allowed even when evaluationError is
// set. The service account asks nothing.
func TestBrandRepositoryCallerMayUpdate(t *testing.T) {
	for _, allowed := range []bool{true, false} {
		sa, caller, repo := brandWriteClients(t)
		var asked *authv1.SelfSubjectAccessReview
		caller.PrependReactor("create", "selfsubjectaccessreviews", func(action k8stesting.Action) (bool, runtime.Object, error) {
			review, ok := action.(k8stesting.CreateAction).GetObject().(*authv1.SelfSubjectAccessReview)
			require.True(t, ok)
			asked = review.DeepCopy()
			review = review.DeepCopy()
			review.Status = authv1.SubjectAccessReviewStatus{Allowed: allowed, EvaluationError: "a binding names a missing role"}
			return true, review, nil
		})
		got, err := repo.CallerMayUpdate(context.Background())
		require.NoError(t, err)
		assert.Equal(t, allowed, got)
		require.NotNil(t, asked)
		assert.Equal(t, &authv1.ResourceAttributes{
			Namespace: "dashboard-ns", Resource: "configmaps", Verb: "update", Name: branding.ConfigMapName,
		}, asked.Spec.ResourceAttributes)
		assert.Len(t, caller.Actions(), 1, "one review")
		assert.Empty(t, sa.Actions(), "nothing with the service account")
	}
}

// A review that gives no answer is an error and never a yes: a failed review call, no caller
// clients, or a caller that cannot be resolved (which answers 401 like other caller routes).
func TestBrandRepositoryCallerMayUpdateErrors(t *testing.T) {
	sa, caller, repo := brandWriteClients(t)
	caller.PrependReactor("create", "selfsubjectaccessreviews", func(k8stesting.Action) (bool, runtime.Object, error) {
		return true, nil, k8serrors.NewServiceUnavailable("down")
	})
	allowed, err := repo.CallerMayUpdate(context.Background())
	require.Error(t, err)
	assert.True(t, k8serrors.IsServiceUnavailable(err), "%v", err)
	assert.False(t, allowed)

	allowed, err = NewBrandRepository(sa, nil, "dashboard-ns").CallerMayUpdate(context.Background())
	require.ErrorIs(t, err, ErrCallerClientsUnavailable)
	assert.False(t, allowed)

	unresolved := func(context.Context) (kubernetes.Interface, dynamic.Interface, error) {
		return nil, nil, httpcontract.ErrIdentityUnresolved
	}
	allowed, err = NewBrandRepository(sa, unresolved, "dashboard-ns").CallerMayUpdate(context.Background())
	require.ErrorIs(t, err, ErrCallerClientsUnavailable)
	require.ErrorIs(t, err, httpcontract.ErrIdentityUnresolved)
	assert.False(t, allowed)
	assert.Empty(t, sa.Actions(), "no service-account fallback")
}

// Without the caller's clients there is no write at all, and no service-account fallback.
func TestBrandRepositoryUpdateWithoutTheCaller(t *testing.T) {
	sa := kubefake.NewSimpleClientset(storedBrandCM())
	_, err := NewBrandRepository(sa, nil, "dashboard-ns").Update(context.Background(), storedBrandCM())
	require.ErrorIs(t, err, ErrCallerClientsUnavailable)

	unresolved := func(context.Context) (kubernetes.Interface, dynamic.Interface, error) {
		return nil, nil, httpcontract.ErrIdentityUnresolved
	}
	_, err = NewBrandRepository(sa, unresolved, "dashboard-ns").Update(context.Background(), storedBrandCM())
	require.ErrorIs(t, err, ErrCallerClientsUnavailable)
	require.ErrorIs(t, err, httpcontract.ErrIdentityUnresolved, "answers 401 like other caller routes")
	assert.Empty(t, sa.Actions())
}
