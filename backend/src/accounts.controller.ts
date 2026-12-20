import { Controller, Get, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { ApiService } from './api.service.js';
import { farmActions } from '../../lib/server.mjs';

@Controller('api')
export class AccountsController {
  constructor(private readonly api: ApiService) {}

  @Get('session')
  getSession(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['GET session']);
  }

  @Post('register')
  postRegister(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST register']);
  }

  @Post('setup')
  postSetup(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST setup']);
  }

  @Post('login')
  postLogin(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST login']);
  }

  @Post('forgot-password')
  postForgotPassword(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST forgot-password']);
  }

  @Post('reset-password')
  postResetPassword(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST reset-password']);
  }

  @Post('logout')
  postLogout(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST logout']);
  }

  @Post('language')
  postLanguage(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST language']);
  }

  @Post('email')
  postEmail(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST email']);
  }

  @Post('password')
  postPassword(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST password']);
  }

  @Get('users')
  getUsers(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['GET users']);
  }

  @Post('users')
  postUsers(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST users']);
  }

  @Post('user-language')
  postUserLanguage(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST user-language']);
  }

  @Post('user-status')
  postUserStatus(@Req() req: Request, @Res() res: Response) {
    return this.api.farm(req, res, farmActions['POST user-status']);
  }
}
