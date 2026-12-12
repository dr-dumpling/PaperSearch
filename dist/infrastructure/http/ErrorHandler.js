/**
 * Unified Error Handler for API requests
 * Provides consistent error handling across all platforms
 */
import { sanitizeRequest, maskSensitiveData } from '../security/SecurityUtils.js';
import { logDebug } from '../../utils/Logger.js';
/**
 * API Error codes and their meanings
 */
export const HTTP_ERROR_CODES = {
    400: 'Bad Request - Invalid parameters or syntax',
    401: 'Unauthorized - Invalid or missing API key',
    403: 'Forbidden - Access denied or rate limit exceeded',
    404: 'Not Found - Resource does not exist',
    405: 'Method Not Allowed - HTTP method not supported',
    408: 'Request Timeout - Server took too long to respond',
    429: 'Too Many Requests - Rate limit exceeded',
    500: 'Internal Server Error - Server error',
    502: 'Bad Gateway - Server communication error',
    503: 'Service Unavailable - Server temporarily unavailable',
    504: 'Gateway Timeout - Server timeout'
};
/**
 * Custom API Error class with detailed information
 */
export class ApiError extends Error {
    status;
    platform;
    operation;
    timestamp;
    retryable;
    details;
    constructor(options) {
        super(options.message);
        this.name = 'ApiError';
        this.status = options.status;
        this.platform = options.platform;
        this.operation = options.operation;
        this.timestamp = new Date().toISOString();
        this.details = options.details;
        // Determine if error is retryable
        this.retryable = this.isRetryable(options.status);
    }
    isRetryable(status) {
        if (!status)
            return true;
        // Retryable: rate limits, timeouts, server errors
        return [408, 429, 500, 502, 503, 504].includes(status);
    }
    toJSON() {
        return {
            name: this.name,
            message: this.message,
            status: this.status,
            platform: this.platform,
            operation: this.operation,
            timestamp: this.timestamp,
            retryable: this.retryable
        };
    }
}
/**
 * The message with what looks like a key masked (`key=…`, `token=…`, long runs of letters and
 * digits); the rest stays readable. Masking the whole message made every such error unreadable.
 */
export function maskTokens(message) {
    return String(message || '')
        .replace(/((?:api[_-]?key|apikey|key|token|secret|password|auth)=)[^&\s]+/gi, '$1***')
        .replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{24,}\b/g, token => maskSensitiveData(token));
}
/**
 * Error Handler class for unified error processing
 */
export class ErrorHandler {
    platform;
    verbose;
    constructor(platform, verbose = false) {
        this.platform = platform;
        this.verbose = verbose || process.env.NODE_ENV === 'development';
    }
    /**
     * Handle HTTP errors from axios or similar libraries
     */
    handleHttpError(error, operation) {
        // Already this handler's own message (a source that reports, then catches and reports again).
        if (error instanceof ApiError && error.platform === this.platform)
            throw error;
        // Another source's, for a source searched through it (bioRxiv and medRxiv through Europe PMC, USENIX through
        // DBLP, SSRN through Crossref): said as this source's, so the report names the source asked for (2026-12-12).
        if (error instanceof ApiError) {
            const reason = error.message.replace(new RegExp(`^${error.platform}\\s+\\S+\\s+failed:\\s*`, 'i'), '');
            throw new ApiError({ message: `${this.platform} ${operation} failed: ${reason} (through ${error.platform})`,
                status: error.status, platform: this.platform, operation });
        }
        const status = error.response?.status;
        const responseMessage = this.extractErrorMessage(error);
        const url = error.config?.url;
        const method = error.config?.method?.toUpperCase() || 'GET';
        // Sanitize sensitive data before logging
        const sanitizedConfig = sanitizeRequest(error.config);
        const sanitizedUrl = url ? this.sanitizeUrl(url) : 'unknown';
        // Log error details (sanitized)
        this.logError({
            status,
            message: responseMessage,
            url: sanitizedUrl,
            method,
            operation,
            config: this.verbose ? sanitizedConfig : undefined,
            responseData: this.verbose ? error.response?.data : undefined
        });
        // Create user-friendly error message
        const userMessage = this.createUserMessage(status, responseMessage, operation);
        throw new ApiError({
            message: userMessage,
            status,
            platform: this.platform,
            operation,
            details: this.verbose ? { url: sanitizedUrl, method } : undefined
        });
    }
    /**
     * Handle generic errors
     */
    handleError(error, operation) {
        if (error.response) {
            // HTTP error
            this.handleHttpError(error, operation);
        }
        const message = error.message || 'Unknown error occurred';
        this.logError({
            message,
            operation,
            stack: this.verbose ? error.stack : undefined
        });
        throw new ApiError({
            message: `${this.platform} ${operation} failed: ${message}`,
            platform: this.platform,
            operation
        });
    }
    /**
     * Extract error message from various error formats
     */
    extractErrorMessage(error) {
        // Try different error message locations
        const candidates = [
            error.response?.data?.message,
            error.response?.data?.error?.message,
            error.response?.data?.error?.error_description,
            error.response?.data?.error,
            error.response?.data?.detail,
            error.response?.data?.['service-error']?.status?.statusText,
            error.response?.data?.apiMessage,
            error.response?.statusText,
            error.message
        ];
        for (const candidate of candidates) {
            if (candidate && typeof candidate === 'string') {
                return candidate;
            }
        }
        return 'Unknown error';
    }
    /**
     * Create user-friendly error message
     */
    createUserMessage(status, message, operation) {
        const statusDesc = status ? HTTP_ERROR_CODES[status] : '';
        // Platform-specific messages
        if (status === 401) {
            if (/not authorized|insufficient|permission|entitlement|access.*requested/i.test(message)) {
                return `${this.platform}: API key was accepted but does not have permission for this API product, view, or resource.`;
            }
            return `${this.platform}: Invalid or missing API key. Please check your credentials.`;
        }
        if (status === 403) {
            return `${this.platform}: Access forbidden. This may be due to rate limiting or insufficient permissions.`;
        }
        if (status === 404) {
            return `${this.platform}: Resource not found. The requested item may not exist.`;
        }
        if (status === 429) {
            return `${this.platform}: Rate limit exceeded. Please wait before making more requests.`;
        }
        if (status && status >= 500) {
            return `${this.platform}: Server error (${status}). The service may be temporarily unavailable.`;
        }
        // Generic message
        const prefix = `${this.platform} ${operation} failed`;
        const statusInfo = status ? ` (${status}${statusDesc ? ': ' + statusDesc : ''})` : '';
        return `${prefix}${statusInfo}: ${maskTokens(message)}`;
    }
    /**
     * Sanitize URL for logging
     */
    sanitizeUrl(url) {
        try {
            const urlObj = new URL(url);
            // Remove sensitive query parameters
            const sensitiveParams = ['api_key', 'apikey', 'key', 'token', 'secret', 'auth'];
            sensitiveParams.forEach(param => {
                if (urlObj.searchParams.has(param)) {
                    urlObj.searchParams.set(param, '***');
                }
            });
            return urlObj.toString();
        }
        catch {
            // If URL parsing fails, mask the entire thing
            return '***sanitized-url***';
        }
    }
    /**
     * Log error with consistent format: development only. The error itself goes on to
     * the caller, which reports it (a source's errors and warnings); printed on stderr as
     * well it stopped scripts that treat stderr as failure (Windows PowerShell, 2026-11-11).
     */
    logError(details) {
        logDebug(`[${this.platform}] Error:`, {
            timestamp: new Date().toISOString(),
            ...details
        });
    }
    /**
     * Check if an error is retryable
     */
    static isRetryable(error) {
        if (error instanceof ApiError) {
            return error.retryable;
        }
        const status = error.response?.status;
        if (!status)
            return true;
        return [408, 429, 500, 502, 503, 504].includes(status);
    }
    /**
     * Get suggested retry delay based on error
     */
    static getRetryDelay(error, attempt = 1) {
        const status = error.response?.status || error.status;
        // For rate limiting and temporary server errors, check Retry-After first.
        if (status === 429 || (status && status >= 500)) {
            const headers = error.response?.headers;
            const retryAfter = headers?.['retry-after'] ?? headers?.['Retry-After'] ?? headers?.get?.('retry-after');
            if (retryAfter !== undefined && retryAfter !== null) {
                const value = Array.isArray(retryAfter) ? retryAfter[0] : String(retryAfter);
                const seconds = Number(value);
                if (Number.isFinite(seconds)) {
                    return Math.max(0, seconds * 1000);
                }
                const retryAt = Date.parse(value);
                if (!Number.isNaN(retryAt)) {
                    return Math.max(0, retryAt - Date.now());
                }
            }
            if (status === 429) {
                // Default: exponential backoff for rate limits
                return Math.min(60000, 1000 * Math.pow(2, attempt));
            }
            // Server errors use a shorter cap than rate-limit responses.
            return Math.min(30000, 1000 * Math.pow(2, attempt));
        }
        // Default delay
        return 1000 * attempt;
    }
    /**
     * Retry a function with exponential backoff and full jitter
     */
    static async retryWithBackoff(fn, options = {}) {
        const { maxRetries = 3, initialDelayMs = 1000, maxDelayMs = 30000, context = 'operation', respectRetryAfter = false } = options;
        let lastError;
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
            try {
                return await fn();
            }
            catch (error) {
                lastError = error;
                if (attempt >= maxRetries || !ErrorHandler.isRetryable(error)) {
                    throw error;
                }
                // Exponential backoff with full jitter by default. Scraping providers
                // can opt into the server-provided Retry-After value to avoid a second
                // request while the provider is explicitly asking us to wait.
                const baseDelay = Math.min(maxDelayMs, initialDelayMs * Math.pow(2, attempt));
                const jitteredDelay = Math.floor(Math.random() * baseDelay);
                const suggestedDelay = respectRetryAfter
                    ? Math.min(maxDelayMs, ErrorHandler.getRetryDelay(error, attempt + 1))
                    : undefined;
                const delay = suggestedDelay === undefined ? jitteredDelay : suggestedDelay;
                logDebug(`[Retry] ${context} attempt ${attempt + 1}/${maxRetries} failed, retrying in ${delay}ms`);
                await new Promise(resolve => setTimeout(resolve, delay));
            }
        }
        throw lastError;
    }
}
export default ErrorHandler;
//# sourceMappingURL=ErrorHandler.js.map