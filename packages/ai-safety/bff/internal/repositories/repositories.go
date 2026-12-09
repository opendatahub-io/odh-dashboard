package repositories

import "crypto/x509"

// Repositories struct is a single convenient container to hold and represent all our repositories.
type Repositories struct {
	HealthCheck *HealthCheckRepository
	User        *UserRepository
	Namespace   *NamespaceRepository
	Guardrails  *GuardrailsRepository
}

// GuardrailsLocalConfig carries the local-development overrides for reaching
// guardrail services from a BFF running outside the cluster. Both are unset
// (nil receiver / empty fields) in cluster deployments.
type GuardrailsLocalConfig struct {
	// DialMap redirects guardrail service connections to alternate dial
	// addresses, typically `oc port-forward` listeners; the request URL is
	// left untouched so service certificate validation keeps working. See
	// config.GuardrailsDialMap.
	DialMap map[string]string
	// RouteCAs validates route certificates in local development (the
	// cluster router's CA); nil uses the system pool, which verifies the
	// default router certificate for in-cluster callers. Route
	// certificates are signed by the ingress operator CA, not the service
	// serving CA.
	RouteCAs *x509.CertPool
}

func NewRepositories(local *GuardrailsLocalConfig) *Repositories {
	return &Repositories{
		HealthCheck: NewHealthCheckRepository(),
		User:        NewUserRepository(),
		Namespace:   NewNamespaceRepository(),
		Guardrails:  NewGuardrailsRepository(local),
	}
}
