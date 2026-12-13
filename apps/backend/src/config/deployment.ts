export type DeploymentEnvironment = 'production' | 'preview' | 'development';

/**
 * Platform-neutral deployment environment, set explicitly per service as
 * `DEPLOYMENT_ENV` (Railway, CI).
 *
 * An unknown or unset value resolves to `undefined` rather than a guessed
 * environment: callers must not treat an unrecognized name as production.
 */
export function loadDeploymentEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): DeploymentEnvironment | undefined {
  const raw = env['DEPLOYMENT_ENV'];
  switch (raw) {
    case 'production':
    case 'preview':
    case 'development':
      return raw;
    default:
      return undefined;
  }
}
