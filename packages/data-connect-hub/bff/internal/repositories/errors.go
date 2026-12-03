package repositories

// InvalidUpstreamResponseError identifies an upstream response that cannot be
// decoded or does not satisfy the required response envelope.
type InvalidUpstreamResponseError struct {
	Err error
}

func (e *InvalidUpstreamResponseError) Error() string {
	return e.Err.Error()
}

func (e *InvalidUpstreamResponseError) Unwrap() error {
	return e.Err
}
