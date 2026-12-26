import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpStatus,
  HttpException,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let errors: string[] | undefined;
    let code: string | undefined;
    let stockIssues: Array<{ productId: string; requested: number; available: number }> | undefined;

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const exceptionResponse = exception.getResponse();
      
      if (typeof exceptionResponse === 'string') {
        message = exceptionResponse;
      } else if (typeof exceptionResponse === 'object' && exceptionResponse !== null) {
        const resp = exceptionResponse as any;
        message = resp.message || exception.message;
        // Expose only public checkout problem codes, not arbitrary exception details.
        if (['POS_TAX_UNAVAILABLE', 'POS_TAX_REVIEW', 'POS_STOCK_CHANGED', 'POS_QUOTE_CHANGED'].includes(resp.code)) {
          code = resp.code;
        }
        if (code === 'POS_STOCK_CHANGED' && Array.isArray(resp.stockIssues)) {
          stockIssues = resp.stockIssues
            .filter((line: any) => line && typeof line.productId === 'string' && Number.isFinite(line.requested) && Number.isFinite(line.available))
            .map(({ productId, requested, available }: any) => ({ productId, requested, available }));
        }
        // Handle validation errors array
        if (Array.isArray(resp.message)) {
          errors = resp.message;
          message = resp.message.join(', ');
        }
      }
      
      this.logger.error(`${request.method} ${request.url}`, exception);
    } else if (exception instanceof Error) {
      message = exception.message;
      this.logger.error(
        `${request.method} ${request.url}`,
        exception.stack,
      );
    } else {
      this.logger.error(
        `${request.method} ${request.url}`,
        JSON.stringify(exception),
      );
    }

    const errorResponse: any = {
      statusCode: status,
      timestamp: new Date().toISOString(),
      path: request.url,
      method: request.method,
      message,
    };

    if (code) errorResponse.code = code;
    if (stockIssues) errorResponse.stockIssues = stockIssues;

    if (errors) {
      errorResponse.errors = errors;
    }

    // Check if response has already been sent (e.g., by redirects)
    if (!response.headersSent) {
      response.status(status).json(errorResponse);
    }
  }
}
