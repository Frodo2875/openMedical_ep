import {createMiddleware} from 'hono/factory';
import {getDb,type SqliteDatabase} from '../db/client';
import {isAuthEnabled} from '../auth/password';
import {validateSession} from '../auth/session';
export function hasFamilyData(db:SqliteDatabase){return !!db.prepare("SELECT 1 FROM sqlite_master WHERE name='family_owners'").get()&&!!db.prepare("SELECT 1 FROM family_owners WHERE kind='member' LIMIT 1").get()}
export function sessionAdmin(cookie?:string){const token=cookie?.match(/(?:^|;\s*)medkit_session=([^;]*)/)?.[1];return isAuthEnabled()&&!!token&&validateSession(token)}
// If a household was created, removing its password must not publish legacy data APIs.
export const familyProtection=createMiddleware(async(c,next)=>{
 if(hasFamilyData(getDb())){if(!isAuthEnabled())return c.json({error:'家庭数据已启用，必须恢复登录密码配置才能访问'},503);if(!sessionAdmin(c.req.header('cookie')))return c.json({error:'需要家庭管理员登录'},401)}await next();
});
export const requireFamilyAdmin=createMiddleware(async(c,next)=>{if(!isAuthEnabled())return c.json({error:'请先配置AUTH_PASSWORD_HASH并登录，家庭功能需要管理员认证'},409);if(!sessionAdmin(c.req.header('cookie')))return c.json({error:'需要家庭管理员登录'},401);c.header('Cache-Control','no-store');await next()});
