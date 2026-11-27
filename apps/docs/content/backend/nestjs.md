# NestJS

`@formriff/permission-kit/nest` provides guards and decorators for NestJS, for HTTP and GraphQL. It has no dependency on `@nestjs/common`.

## Per route

`authorize()` returns a guard instance. Put it after your authentication guard:

```ts
import { Controller, Delete, Param, UseGuards } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { authorize } from '@formriff/permission-kit/nest';

@Controller('users')
export class UsersController {
  @Delete(':id')
  @UseGuards(AuthGuard('jwt'), authorize(permissions, 'users:delete'))
  remove(@Param('id') id: string) {}
}
```

The subject defaults to `request.user`. The guard throws a 401 error without a subject, and returns `false` when access is denied, which Nest turns into `403 Forbidden`.

## Globally, with decorators

Register one global guard and describe requirements with decorators:

```ts [app.module.ts]
import { APP_GUARD } from '@nestjs/core';
import { createPermissionsGuard } from '@formriff/permission-kit/nest';

@Module({
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard }, // authentication first
    { provide: APP_GUARD, useValue: createPermissionsGuard(permissions, { undecorated: 'deny' }) },
  ],
})
export class AppModule {}
```

```ts [reports.controller.ts]
import { RequireAnyPermission, RequirePermissions, SkipPermissions } from '@formriff/permission-kit/nest';

@RequirePermissions('reports:read')
@Controller('reports')
export class ReportsController {
  @Get()
  list() {}

  @RequirePermissions('reports:export')
  @Get('export')
  export() {} // needs reports:read AND reports:export

  @RequireAnyPermission('reports:export', 'audit:read')
  @Get('summary')
  summary() {}

  @SkipPermissions()
  @Get('health')
  health() {}
}
```

- `undecorated: 'deny'` makes handlers without permission decorators fail closed. Recommended for global guards.
- Class requirements (including those of base controller classes) and handler requirements are combined.
- `@SkipPermissions()` on a handler overrides the class requirements; on a subclass it overrides inherited ones.

> [!IMPORTANT]
> The authentication guard must also be global and registered **before** the permissions guard, so `request.user` is set when the permissions guard runs.

## Resources and organizations

```ts
import { authorize, getAuthorization } from '@formriff/permission-kit/nest';

@Get(':id')
@UseGuards(
  AuthGuard('jwt'),
  authorize(permissions, 'patients:read', {
    tenant: (request) => request.params.org,
    resource: (request) => patients.findOne({ id: request.params.id, organizationId: request.params.org }),
  }),
)
findOne(@Req() request: Request) {
  return getAuthorization(request)?.resource;
}
```

Resolvers receive `(request, executionContext)`. A resource loader that is scoped to the active organization may throw `NotFoundException` itself.

## GraphQL and other transports

For GraphQL, the request is read from `getArgs()[2].req`, so the guards work with `@nestjs/graphql` out of the box. For other transports (WebSockets, microservices), pass `request: (context) => ...` to read the request or message yourself.
