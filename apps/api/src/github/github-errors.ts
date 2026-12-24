import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

/** Module-level error factories: fixed English messages and stable error codes. */

export function githubNotConfigured(): ServiceUnavailableException {
  return new ServiceUnavailableException(
    'GitHub integration is not configured',
    { errorCode: 'github_not_configured' },
  );
}

export function githubUnavailable(): ServiceUnavailableException {
  return new ServiceUnavailableException('GitHub is unavailable', {
    errorCode: 'github_unavailable',
  });
}

export function githubAuthorizationRequired(): ForbiddenException {
  return new ForbiddenException('Connect a GitHub account to continue', {
    errorCode: 'github_authorization_required',
  });
}

export function githubRepositoryAccessDenied(): ForbiddenException {
  return new ForbiddenException(
    'The GitHub account cannot read this private repository',
    { errorCode: 'github_repository_access_denied' },
  );
}

export function githubInstallationNotFound(): NotFoundException {
  return new NotFoundException('GitHub installation not found', {
    errorCode: 'github_installation_not_found',
  });
}

export function githubInstallationAccessDenied(): ForbiddenException {
  return new ForbiddenException(
    'The GitHub account cannot access this installation',
    { errorCode: 'github_installation_access_denied' },
  );
}

export function githubRepositoryNotFound(): NotFoundException {
  return new NotFoundException('GitHub repository not found', {
    errorCode: 'github_repository_not_found',
  });
}

export function githubNotConnected(): NotFoundException {
  return new NotFoundException('GitHub repository is not connected', {
    errorCode: 'github_not_connected',
  });
}

export function githubAlreadyConnected(): ConflictException {
  return new ConflictException('The project already has a GitHub repository', {
    errorCode: 'github_already_connected',
  });
}

export function githubRepositoryTaken(): ConflictException {
  return new ConflictException(
    'The GitHub repository is connected to another project',
    { errorCode: 'github_repository_taken' },
  );
}

export function githubConnectionConflict(): ConflictException {
  return new ConflictException(
    'The GitHub connection has changed; reload settings and retry',
    { errorCode: 'github_connection_conflict' },
  );
}

export function githubPullRequestNotFound(): NotFoundException {
  return new NotFoundException('GitHub pull request not found', {
    errorCode: 'github_pull_request_not_found',
  });
}

export function githubPullRequestUrlInvalid(): BadRequestException {
  return new BadRequestException(
    'The URL is not a pull request of the connected repository',
    { errorCode: 'github_pull_request_url_invalid' },
  );
}

export function githubPullRequestAlreadyLinked(): ConflictException {
  return new ConflictException(
    'The pull request is already linked to this task',
    { errorCode: 'github_pull_request_already_linked' },
  );
}
