import { HandlerNotFoundError } from '../errors.js';
import {
  createErrorResponse,
  type HttpException,
  InternalServerErrorException,
  isHttpException,
  NotAcceptableException,
  NotFoundException,
} from '../exceptions.js';
import { appendVaryHeader } from '../header-helpers.js';
import {
  HTTP_FORM_MEDIA_TYPE,
  HTTP_FORM_VALIDATION,
  parseHttpFormErrors,
  readHttpFormRejection,
} from '../form-representation.js';
import type {
  DispatcherLogger,
  FrameworkResponse,
  HandlerDescriptor,
  HtmlErrorRepresentationProvider,
  HttpErrorRepresentationContext,
  HttpErrorRepresentationOptions,
  RequestContext,
} from '../types.js';
import { canNegotiateHtml, readAcceptHeader, selectErrorRepresentation } from './dispatch-error-negotiation.js';
import { isRequestAborted } from './request-abort.js';

const HTML_CONTENT_TYPE = 'text/html; charset=utf-8';
const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';
const NOT_ACCEPTABLE_MESSAGE = 'No acceptable response representation found.';
const PROVIDER_FAILURE_MESSAGE =
  'HTML error representation provider threw before response commit; falling back to canonical JSON.';

type WriteErrorResponseOptions = {
  readonly handler?: HandlerDescriptor;
  readonly logger?: DispatcherLogger;
  readonly representation?: HttpErrorRepresentationOptions;
  readonly varyAccept?: boolean;
};

function toHttpException(error: unknown): HttpException {
  if (isHttpException(error)) {
    return error;
  }

  if (error instanceof HandlerNotFoundError) {
    const message = error instanceof Error ? error.message : 'Resource not found.';
    return new NotFoundException(message, { cause: error });
  }

  return new InternalServerErrorException('Internal server error.', { cause: error });
}

function isHttpRepresentationEligible(error: unknown): boolean {
  return isHttpException(error) || error instanceof HandlerNotFoundError;
}

function createRepresentationContext(
  error: HttpException,
  requestContext: RequestContext,
  handler: HandlerDescriptor | undefined,
): HttpErrorRepresentationContext {
  return {
    container: requestContext.container,
    error,
    ...(readHttpFormRejection(error) !== undefined
      ? { validationOrigin: 'form' as const }
      : requestContext.metadata[HTTP_FORM_VALIDATION] === error
        ? { validationOrigin: 'dto' as const }
        : {}),
    ...(handler === undefined ? {} : { handler }),
    json: createErrorResponse(error, requestContext.requestId),
    request: requestContext.request,
    ...(requestContext.requestId === undefined ? {} : { requestId: requestContext.requestId }),
  };
}

async function isHtmlAvailable(
  provider: HtmlErrorRepresentationProvider,
  context: HttpErrorRepresentationContext,
): Promise<boolean> {
  return provider.canRender === undefined || (await provider.canRender(context));
}

function setNegotiatedHeaders(response: FrameworkResponse, contentType: string): void {
  response.setHeader('Content-Type', contentType);
  appendVaryHeader(response, 'Accept');
}

async function writeBody(
  requestContext: RequestContext,
  status: number,
  contentType: string,
  body: unknown,
): Promise<void> {
  if (requestContext.response.committed || isRequestAborted(requestContext.request)) {
    return;
  }

  requestContext.response.setStatus(status);
  setNegotiatedHeaders(requestContext.response, contentType);
  await requestContext.response.send(requestContext.request.method.toUpperCase() === 'HEAD' ? undefined : body);
}

async function writeCanonicalJson(error: HttpException, requestContext: RequestContext): Promise<void> {
  await writeBody(
    requestContext,
    error.status,
    JSON_CONTENT_TYPE,
    createErrorResponse(error, requestContext.requestId),
  );
}

/**
 * Writes one HTTP-owned error representation when the response remains writable.
 *
 * @param error Failure classified by the HTTP dispatch pipeline.
 * @param requestContext Active request and response context.
 * @param options Matched-handler, logger, and optional HTML provider settings.
 * @returns A promise that settles after the selected response is written or skipped.
 */
export async function writeErrorResponse(
  error: unknown,
  requestContext: RequestContext,
  options: WriteErrorResponseOptions = {},
): Promise<void> {
  if (requestContext.response.committed || isRequestAborted(requestContext.request)) {
    return;
  }

  if (options.varyAccept) {
    appendVaryHeader(requestContext.response, 'Accept');
  }

  const httpError = toHttpException(error);
  const provider = options.representation?.html;
  const acceptHeader = readAcceptHeader(requestContext);
  const representationContext = createRepresentationContext(httpError, requestContext, options.handler);
  if (
    requestContext.request.method.toUpperCase() === 'GET' &&
    acceptHeader?.trim().toLowerCase() === 'application/vnd.fluo.react-navigation+json;v=2'
  ) {
    await writeCanonicalJson(httpError, requestContext);
    return;
  }
  if (
    requestContext.request.method.toUpperCase() === 'POST' &&
    acceptHeader?.trim().toLowerCase() === HTTP_FORM_MEDIA_TYPE
  ) {
    let errors = readHttpFormRejection(httpError);
    if (errors === undefined && representationContext.validationOrigin === 'dto' && options.representation?.form) {
      try {
        errors = parseHttpFormErrors(await options.representation.form.project(representationContext));
      } catch (providerError) {
        if (isRequestAborted(requestContext.request)) return;
        options.logger?.error(
          'Form error projection failed; retaining canonical JSON.',
          providerError,
          'HttpDispatcher',
        );
      }
    }
    if (errors !== undefined) {
      requestContext.response.setHeader(
        'Cache-Control',
        [requestContext.response.headers['Cache-Control'], 'private, no-store'].filter(Boolean).join(', '),
      );
      await writeBody(requestContext, httpError.status, HTTP_FORM_MEDIA_TYPE, {
        version: 1,
        outcome: 'validation',
        ...errors,
      });
      return;
    }
    await writeCanonicalJson(httpError, requestContext);
    return;
  }

  if (provider === undefined || !isHttpRepresentationEligible(error)) {
    requestContext.response.setStatus(httpError.status);
    if (requestContext.request.method.toUpperCase() === 'HEAD') {
      requestContext.response.setHeader('Content-Type', JSON_CONTENT_TYPE);
      await requestContext.response.send(undefined);
      return;
    }
    await requestContext.response.send(createErrorResponse(httpError, requestContext.requestId));
    return;
  }

  let htmlAvailable = false;

  try {
    htmlAvailable = canNegotiateHtml(acceptHeader) && (await isHtmlAvailable(provider, representationContext));
  } catch (providerError) {
    if (isRequestAborted(requestContext.request)) {
      return;
    }
    options.logger?.error(PROVIDER_FAILURE_MESSAGE, providerError, 'HttpDispatcher');
    await writeCanonicalJson(httpError, requestContext);
    return;
  }

  if (requestContext.response.committed || isRequestAborted(requestContext.request)) {
    return;
  }

  const selected = selectErrorRepresentation(acceptHeader, htmlAvailable);

  if (selected === undefined) {
    await writeCanonicalJson(new NotAcceptableException(NOT_ACCEPTABLE_MESSAGE), requestContext);
    return;
  }

  if (selected === 'json') {
    await writeCanonicalJson(httpError, requestContext);
    return;
  }

  if (requestContext.request.method.toUpperCase() === 'HEAD') {
    await writeBody(requestContext, httpError.status, HTML_CONTENT_TYPE, undefined);
    return;
  }

  let body: string | Uint8Array;
  try {
    body = await provider.render(representationContext);
  } catch (providerError) {
    if (isRequestAborted(requestContext.request)) {
      return;
    }
    options.logger?.error(PROVIDER_FAILURE_MESSAGE, providerError, 'HttpDispatcher');
    await writeCanonicalJson(httpError, requestContext);
    return;
  }

  await writeBody(requestContext, httpError.status, HTML_CONTENT_TYPE, body);
}
