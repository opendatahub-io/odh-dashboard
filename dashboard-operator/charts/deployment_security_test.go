package charts_test

import (
	"os/exec"
	"strings"
	"testing"

	appsv1 "k8s.io/api/apps/v1"
	corev1 "k8s.io/api/core/v1"
	"sigs.k8s.io/yaml"
)

func TestDeploymentSupportsReadOnlyRootFilesystem(t *testing.T) {
	if _, err := exec.LookPath("helm"); err != nil {
		t.Skip("helm not installed")
	}

	output, err := renderChartTemplate("../charts/dashboard", "--namespace", "opendatahub")
	if err != nil {
		t.Fatalf("render chart: %v", err)
	}

	var deployment appsv1.Deployment
	for _, doc := range strings.Split(output, "---") {
		doc = strings.TrimSpace(doc)
		if doc == "" || !strings.Contains(doc, "kind: Deployment") {
			continue
		}
		if err := yaml.Unmarshal([]byte(doc), &deployment); err != nil {
			t.Fatalf("parse Deployment: %v", err)
		}
		break
	}
	if deployment.Name == "" {
		t.Fatal("expected a Deployment in rendered chart output")
	}

	podSpec := deployment.Spec.Template.Spec
	if podSpec.SecurityContext == nil || podSpec.SecurityContext.FSGroup == nil || *podSpec.SecurityContext.FSGroup != 65532 {
		t.Fatal("pod fsGroup must be 65532 so the manifest staging and tmp emptyDir volumes are writable by the manager")
	}

	manager := findContainer(podSpec.Containers, "manager")
	if manager == nil {
		t.Fatal("expected a manager container")
	}
	if manager.SecurityContext == nil || manager.SecurityContext.ReadOnlyRootFilesystem == nil || !*manager.SecurityContext.ReadOnlyRootFilesystem {
		t.Fatal("manager must set readOnlyRootFilesystem")
	}
	if !hasArg(manager.Args, "--manifests-base-path=/var/lib/odh-dashboard/manifests") {
		t.Fatalf("manager must render from the writable manifests volume, got args %v", manager.Args)
	}
	if !hasVolumeMount(manager.VolumeMounts, "manifests", "/var/lib/odh-dashboard/manifests") {
		t.Fatal("manager must mount the staged manifests volume")
	}

	stageManifests := findContainer(podSpec.InitContainers, "stage-manifests")
	if stageManifests == nil {
		t.Fatal("expected a stage-manifests init container")
	}
	if stageManifests.SecurityContext == nil || stageManifests.SecurityContext.ReadOnlyRootFilesystem == nil || !*stageManifests.SecurityContext.ReadOnlyRootFilesystem {
		t.Fatal("stage-manifests must set readOnlyRootFilesystem")
	}
	if !hasVolumeMount(stageManifests.VolumeMounts, "manifests", "/var/lib/odh-dashboard/manifests") {
		t.Fatal("stage-manifests must populate the manifests volume")
	}
	if len(stageManifests.Command) != 3 || stageManifests.Command[2] != "cp -R /opt/manifests/dashboard/. /var/lib/odh-dashboard/manifests/" {
		t.Fatalf("stage-manifests must copy the image manifest tree, got command %v", stageManifests.Command)
	}

	if !hasEmptyDir(podSpec.Volumes, "manifests") || !hasEmptyDir(podSpec.Volumes, "tmp") {
		t.Fatal("manifests and tmp must be emptyDir volumes")
	}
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
