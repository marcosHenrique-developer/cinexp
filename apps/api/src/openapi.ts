import { applyDecorators } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiParam, ApiQuery } from '@nestjs/swagger';
import { z } from 'zod';

/**
 * Documentação OpenAPI a partir dos schemas Zod.
 *
 * Por que explícito? O @nestjs/swagger descobre parâmetros via `design:paramtypes`
 * (emitDecoratorMetadata), que o tsx/esbuild não gera. A VALIDAÇÃO não depende disso
 * (o StandardSchemaValidationPipe lê o `schema` do decorator); só a documentação.
 */

type Io = 'input' | 'output';

export function jsonSchema(schema: z.ZodType, io: Io = 'output') {
  return z.toJSONSchema(schema, { target: 'openapi-3.0', io, unrepresentable: 'any' }) as Record<string, unknown>;
}

export const ApiZodOk = (schema: z.ZodType) => ApiOkResponse({ schema: jsonSchema(schema) as never });

export const ApiZodBody = (schema: z.ZodType) => ApiBody({ schema: jsonSchema(schema, 'input') as never });

/** Um @ApiQuery por campo do objeto Zod. */
export function ApiZodQuery(schema: z.ZodObject) {
  const js = jsonSchema(schema, 'input') as { properties?: Record<string, object>; required?: string[] };
  return applyDecorators(
    ...Object.entries(js.properties ?? {}).map(([name, s]) =>
      ApiQuery({ name, required: js.required?.includes(name) ?? false, schema: s as never }),
    ),
  );
}

export const ApiIdParam = () => ApiParam({ name: 'id', schema: { type: 'integer', minimum: 1 } });
