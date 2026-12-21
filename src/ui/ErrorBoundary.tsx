import { Component, type ReactNode } from 'react';

// Keeps one broken screen from blanking the whole app. Shows what failed and
// two ways out: try the screen again, or clear the builder draft that may be
// causing it (saved plays in the library are not touched).

export class ErrorBoundary extends Component<{ children: ReactNode; onReset?: () => void }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="crash">
        <h2>That screen hit a bug</h2>
        <p>Your saved plays are safe. Try the screen again first. If it breaks again, clear the play you were building and start it fresh.</p>
        <p className="muted small">Error: {error.message}</p>
        <div className="row tight wrap">
          <button className="primary" onClick={() => this.setState({ error: null })}>
            Try again
          </button>
          <button
            className="secondary"
            onClick={() => {
              try {
                localStorage.removeItem('hst.play.v1');
              } catch {
                /* nothing to clear */
              }
              this.props.onReset?.();
              this.setState({ error: null });
            }}
          >
            Clear the play in progress
          </button>
        </div>
      </div>
    );
  }
}
