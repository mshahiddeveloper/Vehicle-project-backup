import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller.js';
import { AppService } from './app.service.js';

describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [AppService],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  describe('root', () => {
    it('should return api status ok', () => {
      const res = appController.getHello();
      expect(typeof res).toBe('object');
      if (typeof res !== 'object' || res === null) {
        throw new Error('Expected JSON status object');
      }
      expect(res.status).toBe('ok');
      expect(res.service).toBe('Global Vehicle Rental & Transportation Marketplace API');
    });

    it('should return health status ok', async () => {
      const res = await appController.getHealth();
      expect(res.status).toBe('ok');
      expect(res.service).toBe('Global Vehicle Rental Marketplace API');
    });
  });
});
