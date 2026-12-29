import { ConfigService } from '@nestjs/config';
import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Response } from 'express';
import { CookieService } from './services/cookie.service';
import { RefreshTokenGuard } from './guards/refresh-token.guard';
import { PERSONAL_REFRESH_COOKIE } from './persistent-session-policy';

describe('persistent personal session cookie transport', () => {
  const cookies = new CookieService(new ConfigService({NODE_ENV:'production'}));
  const guard = new RefreshTokenGuard(cookies);
  const deviceId = 'a'.repeat(32);
  const personalSessionId = 'b'.repeat(32);
  const token = 'c'.repeat(128);
  function context(request: any): ExecutionContext {
    return {switchToHttp:()=>({getRequest:()=>request})} as unknown as ExecutionContext;
  }
  it('sets a host-only secure, HttpOnly, strictly same-site cookie within the renewal window',()=>{
    const res = {cookie:jest.fn(),clearCookie:jest.fn()};
    cookies.setAuthCookies(res as unknown as Response,'access',token,'csrf',604800);
    expect(PERSONAL_REFRESH_COOKIE).toBe('__Host-smartduka_personal_refresh');
    expect(res.cookie).toHaveBeenCalledWith(PERSONAL_REFRESH_COOKIE,token,{httpOnly:true,secure:true,sameSite:'strict',path:'/',maxAge:604800000});
    expect(res.cookie).not.toHaveBeenCalledWith(CookieService.REFRESH_TOKEN_COOKIE,expect.anything(),expect.anything());
  });
  it('clears the dedicated cookie with the identical path and security attributes',()=>{
    const res = {clearCookie:jest.fn()};
    cookies.clearAuthCookies(res as unknown as Response);
    expect(res.clearCookie).toHaveBeenCalledWith(PERSONAL_REFRESH_COOKIE,{httpOnly:true,secure:true,sameSite:'strict',path:'/'});
  });
  it('accepts only the dedicated cookie for a requested personal renewal',()=>{
    const request:any={body:{personalSessionId,deviceId},headers:{},cookies:{[PERSONAL_REFRESH_COOKIE]:token}};
    expect(guard.canActivate(context(request))).toBe(true);
    expect(request.refreshToken).toBe(token);
    expect(request.refreshTokenSource).toBe('personal_cookie');
  });
  it('rejects absent personal cookies and competing body or bearer credentials',()=>{
    for(const request of [
      {body:{personalSessionId,deviceId},headers:{},cookies:{[CookieService.REFRESH_TOKEN_COOKIE]:token}},
      {body:{personalSessionId,deviceId,refreshToken:token},headers:{},cookies:{[PERSONAL_REFRESH_COOKIE]:token}},
      {body:{personalSessionId,deviceId},headers:{authorization:'Bearer '+token},cookies:{[PERSONAL_REFRESH_COOKIE]:token}}
    ]) expect(()=>guard.canActivate(context(request))).toThrow(UnauthorizedException);
  });
  it('does not select the personal cookie for an ordinary refresh',()=>{
    const request:any={body:{refreshToken:'legacy'},headers:{},cookies:{[PERSONAL_REFRESH_COOKIE]:token}};
    expect(guard.canActivate(context(request))).toBe(true);
    expect(request.refreshTokenSource).toBe('body');
    expect(request.refreshToken).toBe('legacy');
  });
});
