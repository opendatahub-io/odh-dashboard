package charts_test

import (
	"os/exec"
	"strings"
	"testing"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	"sigs.k8s.io/yaml"
)

const defaultManifestsPath = "/var/lib/odh-dashboard/manifests"

func TestDeploymentSupportsReadOnlyRootFilesystem(t *testing.T) {
	if _, err := exec.LookPath("helm"); err != nil {
		t.Skip("helm not installed")
	}

	deployment := renderDeployment(t)

	podSpec := deployment.Spec.Template.Spec
	if podSpec.SecurityContext == nil || podSpec.SecurityContext.FSGroup != nil || podSpec.SecurityContext.FSGroupChangePolicy != nil {
		t.Fatal("pod fsGroup must be unset so OpenShift assigns a namespace-valid group")
	}

	manager := findContainer(podSpec.Containers, "manager")
	if manager == nil {
		t.Fatal("expected a manager container")
	}
	if manager.SecurityContext == nil || manager.SecurityContext.ReadOnlyRootFilesystem == nil || !*manager.SecurityContext.ReadOnlyRootFilesystem {
		t.Fatal("manager must set readOnlyRootFilesystem")
	}
	if !hasArg(manager.Args, "--manifests-base-path="+defaultManifestsPath) {
		t.Fatalf("manager must render from the writable manifests volume, got args %v", manager.Args)
	}
	if !hasVolumeMount(manager.VolumeMounts, "manifests", defaultManifestsPath) {
		t.Fatal("manager must mount the staged manifests volume")
	}

	stageManifests := findContainer(podSpec.InitContainers, "stage-manifests")
	if stageManifests == nil {
		t.Fatal("expected a stage-manifests init container")
	}
	if stageManifests.SecurityContext == nil || stageManifests.SecurityContext.ReadOnlyRootFilesystem == nil || !*stageManifests.SecurityContext.ReadOnlyRootFilesystem {
		t.Fatal("stage-manifests must set readOnlyRootFilesystem")
	}
	if !hasVolumeMount(stageManifests.VolumeMounts, "manifests", defaultManifestsPath) {
		t.Fatal("stage-manifests must populate the manifests volume")
	}
	assertStageManifestsCommand(t, stageManifests)

	if !hasEmptyDir(podSpec.Volumes, "manifests") || !hasEmptyDir(podSpec.Volumes, "tmp") {
		t.Fatal("manifests and tmp must be emptyDir volumes")
	}
}

func TestDeploymentHonorsManifestsBasePathOverride(t *testing.T) {
	if _, err := exec.LookPath("helm"); err != nil {
		t.Skip("helm not installed")
	}

	for _, customPath := range []string{"/var/lib/custom-manifests", "/opt/manifests/dashboard"} {
		t.Run(customPath, func(t *testing.T) {
			deployment := renderDeployment(t, "--set", "manager.manifestsBasePath="+customPath)
			podSpec := deployment.Spec.Template.Spec

			manager := findContainer(podSpec.Containers, "manager")
			if manager == nil {
				t.Fatal("expected a manager container")
			}
			if !hasArg(manager.Args, "--manifests-base-path="+customPath) {
				t.Fatalf("manager must render from the configured manifests path, got args %v", manager.Args)
			}
			if !hasVolumeMount(manager.VolumeMounts, "manifests", customPath) {
				t.Fatal("manager must mount the manifests volume at the configured path")
			}

			stageManifests := findContainer(podSpec.InitContainers, "stage-manifests")
			if stageManifests == nil {
				t.Fatal("expected a stage-manifests init container")
			}
			if !hasVolumeMount(stageManifests.VolumeMounts, "manifests", defaultManifestsPath) {
				t.Fatal("stage-manifests must keep a fixed staging destination")
			}
			assertStageManifestsCommand(t, stageManifests)
		})
	}
}

func assertStageManifestsCommand(t *testing.T, container *corev1.Container) {
	t.Helper()
	if len(container.Command) != 1 || container.Command[0] != "cp" {
		t.Fatalf("stage-manifests command must invoke cp directly, got %v", container.Command)
	}
	wantArgs := []string{"-R", "/opt/manifests/dashboard/.", defaultManifestsPath + "/"}
	if len(container.Args) != len(wantArgs) {
		t.Fatalf("stage-manifests args = %v, want %v", container.Args, wantArgs)
	}
	for i := range wantArgs {
		if container.Args[i] != wantArgs[i] {
			t.Fatalf("stage-manifests args = %v, want %v", container.Args, wantArgs)
		}
	}
}

func renderDeployment(t *testing.T, extraArgs ...string) appsv1.Deployment {
	t.Helper()

	args := append([]string{"--namespace", "opendatahub"}, extraArgs...)
	output, err := renderChartTemplate("../charts/dashboard", args...)
	if err != nil {
		t.Fatalf("render chart: %v", err)
	}

	for _, doc := range strings.Split(output, "---") {
		doc = strings.TrimSpace(doc)
		if doc == "" || !strings.Contains(doc, "kind: Deployment") {
			continue
		}
		var deployment appsv1.Deployment
		if err := yaml.Unmarshal([]byte(doc), &deployment); err != nil {
			t.Fatalf("parse Deployment: %v", err)
		}
		return deployment
	}

	t.Fatal("expected a Deployment in rendered chart output")
	return appsv1.Deployment{}
}

func findContainer(containers []corev1.Container, name string) *corev1.Container {
	for i := range containers {
		if containers[i].Name == name {
			return &containers[i]
		}
	}
	return nil
}

func hasArg(args []string, want string) bool {
	for _, arg := range args {
		if arg == want {
			return true
		}
	}
	return false
}

func hasVolumeMount(mounts []corev1.VolumeMount, name, path string) bool {
	for _, mount := range mounts {
		if mount.Name == name && mount.MountPath == path {
			return true
		}
	}
	return false
}

func hasEmptyDir(volumes []corev1.Volume, name string) bool {
	for _, volume := range volumes {
		if volume.Name == name && volume.EmptyDir != nil {
			return true
		}
	}
	return false
}
