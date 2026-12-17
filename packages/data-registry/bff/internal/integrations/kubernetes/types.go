package kubernetes

import "k8s.io/apimachinery/pkg/types"

type ServiceDetails struct {
	Name                string
	DisplayName         string
	Description         string
	ClusterIP           string
	HTTPPort            int32
	IsHTTPS             bool
	ExternalAddressRest string
}

type RequestIdentity struct {
	UserID string
	Token  string
}

// OpenShiftProject contains only the Project metadata needed for global source validation and
// display. It is populated from the authenticated caller's Project API response.
type OpenShiftProject struct {
	Name        string
	DisplayName string
	Description string
	Phase       string
	UID         types.UID
}

type BearerToken struct {
	raw string
}

func NewBearerToken(t string) BearerToken {
	return BearerToken{raw: t}
}

func (t BearerToken) String() string {
	return "[REDACTED]"
}

func (t BearerToken) Raw() string {
	return t.raw
}
