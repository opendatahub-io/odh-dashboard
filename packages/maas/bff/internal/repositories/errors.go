package repositories

import "errors"

// ErrAlreadyExists is returned when attempting to create a resource that already exists.
var ErrAlreadyExists = errors.New("resource already exists")

// ErrNotFound is returned when a requested resource is not found.
var ErrNotFound = errors.New("resource not found")

// ErrInvalidResourceType is returned when the YAML resource type query parameter is not supported.
var ErrInvalidResourceType = errors.New("invalid resource type")

// ErrTenantNotFound is returned when the selected tenant does not exist.
var ErrTenantNotFound = errors.New("the requested tenant was not found")

// ErrServiceTemplateForbidden is returned when the caller may not use the tenant's service templates.
var ErrServiceTemplateForbidden = errors.New("caller is not allowed to use the service templates of this tenant")

// ErrServiceTemplateNotFound is returned when the tenant has no service template with the requested ID.
var ErrServiceTemplateNotFound = errors.New("the requested service template was not found")

// ErrServiceTemplateConflict is returned when the service template changed since the caller loaded it.
var ErrServiceTemplateConflict = errors.New("this service template was modified by someone else")

// ErrServiceTemplateBeingRemoved is returned on enable while the organization's access is still being removed.
var ErrServiceTemplateBeingRemoved = errors.New("access to the service template is still being removed")

// ErrServiceTemplateNotEnabled is returned when the organization has not enabled the service template.
var ErrServiceTemplateNotEnabled = errors.New("the service template is not enabled for this organization")

// ServiceTemplateInvalidError is returned when a field of a service template request is invalid.
type ServiceTemplateInvalidError struct {
	// Field is the JSON name of the invalid field, empty when the body as a whole is invalid.
	Field   string
	Message string
}

func (e *ServiceTemplateInvalidError) Error() string {
	return e.Message
}
