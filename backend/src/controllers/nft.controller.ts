import { Request, Response } from 'express';
import { nftService } from '../services/nft.service';
import { ResponseHelper } from '../utils/response';
import { logger } from '../utils/logger';

export class NFTController {
  async getCollections(req: Request, res: Response) {
    try {
      const collections = await nftService.getCollections();
      return ResponseHelper.success(res, collections);
    } catch (error) {
      logger.error('Error in getCollections:', error);
      return ResponseHelper.internalServerError(res, 'Failed to retrieve NFT collections');
    }
  }

  async getCollection(req: Request, res: Response) {
    try {
      const { id } = req.params;
      if (!id) {
        return ResponseHelper.badRequest(res, 'Collection ID is required');
      }
      
      const collection = await nftService.getCollectionById(id);
      
      if (!collection) {
        return ResponseHelper.notFound(res, 'NFT collection not found');
      }

      return ResponseHelper.success(res, collection);
    } catch (error) {
      logger.error('Error in getCollection:', error);
      return ResponseHelper.internalServerError(res, 'Failed to retrieve NFT collection');
    }
  }

  async getWineNFTs(req: Request, res: Response) {
    try {
      const { collectionId } = req.query;
      const nfts = await nftService.getWineNFTs(collectionId as string);
      return ResponseHelper.success(res, nfts);
    } catch (error) {
      logger.error('Error in getWineNFTs:', error);
      return ResponseHelper.internalServerError(res, 'Failed to retrieve Wine NFTs');
    }
  }

  async getNFT(req: Request, res: Response) {
    try {
      const { id } = req.params;
      if (!id) {
        return ResponseHelper.badRequest(res, 'NFT ID is required');
      }
      
      const nft = await nftService.getNFTById(id);
      
      if (!nft) {
        return ResponseHelper.notFound(res, 'Wine NFT not found');
      }

      return ResponseHelper.success(res, nft);
    } catch (error) {
      logger.error('Error in getNFT:', error);
      return ResponseHelper.internalServerError(res, 'Failed to retrieve Wine NFT');
    }
  }

  async purchaseNFT(req: Request, res: Response) {
    try {
      const purchaseRequest = req.body;
      const result = await nftService.purchaseNFT(purchaseRequest);
      return ResponseHelper.success(res, result);
    } catch (error) {
      logger.error('Error in purchaseNFT:', error);
      return ResponseHelper.internalServerError(res, error instanceof Error ? error.message : 'Failed to purchase NFT');
    }
  }

  async mintNFT(req: Request, res: Response) {
    try {
      const mintRequest = req.body;
      const nft = await nftService.mintNFT(mintRequest);
      return ResponseHelper.created(res, nft);
    } catch (error) {
      logger.error('Error in mintNFT:', error);
      return ResponseHelper.internalServerError(res, error instanceof Error ? error.message : 'Failed to mint NFT');
    }
  }

  async verifyOwnership(req: Request, res: Response) {
    try {
      const { tokenId, ownerAddress } = req.params;
      if (!tokenId || !ownerAddress) {
        return ResponseHelper.badRequest(res, 'Token ID and owner address are required');
      }
      
      const isOwner = await nftService.verifyNFTOwnership(tokenId, ownerAddress);
      return ResponseHelper.success(res, { isOwner });
    } catch (error) {
      logger.error('Error in verifyOwnership:', error);
      return ResponseHelper.internalServerError(res, 'Failed to verify NFT ownership');
    }
  }

  async getTransactionStatus(req: Request, res: Response) {
    try {
      const { transactionId } = req.params;
      if (!transactionId) {
        return ResponseHelper.badRequest(res, 'Transaction ID is required');
      }
      
      const transaction = await nftService.getTransactionStatus(transactionId);
      
      if (!transaction) {
        return ResponseHelper.notFound(res, 'Transaction not found');
      }

      return ResponseHelper.success(res, transaction);
    } catch (error) {
      logger.error('Error in getTransactionStatus:', error);
      return ResponseHelper.internalServerError(res, 'Failed to retrieve transaction status');
    }
  }
}

export const nftController = new NFTController();