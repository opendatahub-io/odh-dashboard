package repositories

// Repositories struct is a single convenient container to hold and represent all our repositories.
type Repositories struct {
	HealthCheck           *HealthCheckRepository
	User                  *UserRepository
	Namespace             *NamespaceRepository
	ConnectionCredentials *ConnectionCredentialsRepository
	ConnectionAssets      *ConnectionAssetsRepository
}

func NewRepositories() *Repositories {
	return &Repositories{
		HealthCheck:           NewHealthCheckRepository(),
		User:                  NewUserRepository(),
		Namespace:             NewNamespaceRepository(),
		ConnectionCredentials: NewConnectionCredentialsRepository(),
		ConnectionAssets:      NewConnectionAssetsRepository(),
	}
}
