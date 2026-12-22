import { z } from 'zod'
import { ERROR_CATALOG, PROBLEM_CONTENT_TYPE, problemSchema } from './errors.ts'
import { ROUTES, type RouteContract } from './routes.ts'

function jsonSchema(schema: z.ZodType): object {
  // `input` keeps objects open, so an older client tolerates fields added later.
  const entries = Object.entries(z.toJSONSchema(schema, { io: 'input' }))
  return Object.fromEntries(entries.filter(([key]) => key !== '$schema'))
}

function operation(operationId: string, route: RouteContract): object {
  const { status, schema } = route.response
  const responses: Record<string, object> = {
    [String(status)]: {
      description: 'Success',
      ...(schema && { content: { 'application/json': { schema: jsonSchema(schema) } } }),
    },
  }
  for (const code of route.errors) {
    responses[String(ERROR_CATALOG[code].status)] = {
      description: ERROR_CATALOG[code].title,
      content: { [PROBLEM_CONTENT_TYPE]: { schema: jsonSchema(problemSchema) } },
    }
  }
  return {
    operationId,
    summary: route.summary,
    ...(route.body && {
      requestBody: {
        required: true,
        content: { 'application/json': { schema: jsonSchema(route.body) } },
      },
    }),
    responses,
  }
}

export function renderOpenApi(): string {
  const paths: Record<string, Record<string, object>> = {}
  for (const [name, route] of Object.entries<RouteContract>(ROUTES)) {
    paths[route.path] = { ...paths[route.path], [route.method]: operation(name, route) }
  }
  const document = { openapi: '3.1.0', info: { title: 'Kvartplata API', version: '1.0.0' }, paths }
  return `${JSON.stringify(document, null, 2)}\n`
}
