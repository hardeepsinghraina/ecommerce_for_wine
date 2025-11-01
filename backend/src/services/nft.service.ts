import { PrismaClient } from '@prisma/client';
import { 
  WineNFT, 
  NFTCollection, 
  NFTPurchaseRequest, 
  NFTMintRequest,
  BlockchainTransaction,
  NFTMetadata,
  DigitalCertificate
} from '@/types/nft';
import { blockchainService } from '@/services/blockchain.service';
import { logger } from '../utils/logger';

const prisma = new PrismaClient();

export class NFTService {
  async getCollections(): Promise<NFTCollection[]> {
    try {
      const collections = await prisma.nFTCollection.findMany({
        where: { isActive: true },
        orderBy: { createdAt: 'desc' }
      });

      return collections.map(this.mapToNFTCollection);
    } catch (error) {
      logger.error('Error fetching NFT collections:', error);
      throw new Error('Failed to fetch NFT collections');
    }
  }

  async getCollectionById(id: string): Promise<NFTCollection | null> {
    try {
      const collection = await prisma.nFTCollection.findUnique({
        where: { id }
      });

      return collection ? this.mapToNFTCollection(collection) : null;
    } catch (error) {
      logger.error('Error fetching NFT collection:', error);
      throw new Error('Failed to fetch NFT collection');
    }
  }

  async getWineNFTs(collectionId?: string): Promise<WineNFT[]> {
    try {
      const nfts = await prisma.wineNFT.findMany({
        where: {
          isActive: true,
          ...(collectionId && { collectionId })
        },
        include: {
          wine: true,
          collection: true
        },
        orderBy: { createdAt: 'desc' }
      });

      return nfts.map(this.mapToWineNFT);
    } catch (error) {
      logger.error('Error fetching Wine NFTs:', error);
      throw new Error('Failed to fetch Wine NFTs');
    }
  }

  async getNFTById(id: string): Promise<WineNFT | null> {
    try {
      const nft = await prisma.wineNFT.findUnique({
        where: { id },
        include: {
          wine: true,
          collection: true
        }
      });

      return nft ? this.mapToWineNFT(nft) : null;
    } catch (error) {
      logger.error('Error fetching Wine NFT:', error);
      throw new Error('Failed to fetch Wine NFT');
    }
  }

  async purchaseNFT(request: NFTPurchaseRequest): Promise<{ transactionId: string; paymentUrl?: string }> {
    try {
      // Validate wine and collection exist
      const wine = await prisma.wine.findUnique({ where: { id: request.wineId } });
      if (!wine) {
        throw new Error('Wine not found');
      }

      const collection = await prisma.nFTCollection.findUnique({ where: { id: request.collectionId } });
      if (!collection) {
        throw new Error('NFT collection not found');
      }

      // Create pending transaction
      const transaction = await prisma.blockchainTransaction.create({
        data: {
          blockchain: collection.blockchain,
          fromAddress: request.buyerAddress,
          toAddress: collection.contractAddress,
          contractAddress: collection.contractAddress,
          status: 'pending'
        }
      });

      // Process payment based on method
      if (request.paymentMethod === 'crypto') {
        // Initiate blockchain transaction
        const blockchainTx = await blockchainService.initiatePurchase({
          contractAddress: collection.contractAddress,
          buyerAddress: request.buyerAddress,
          wineId: request.wineId,
          amount: request.amount,
          currency: request.currency
        });

        await prisma.blockchainTransaction.update({
          where: { id: transaction.id },
          data: {
            transactionHash: blockchainTx.hash,
            status: 'pending'
          }
        });

        return { transactionId: transaction.id };
      } else {
        // Handle fiat payment - would integrate with payment processor
        // For now, return mock payment URL
        return { 
          transactionId: transaction.id,
          paymentUrl: `/payment/nft/${transaction.id}`
        };
      }
    } catch (error) {
      logger.error('Error purchasing NFT:', error);
      throw new Error('Failed to process NFT purchase');
    }
  }

  async mintNFT(request: NFTMintRequest): Promise<WineNFT> {
    try {
      // Validate wine exists
      const wine = await prisma.wine.findUnique({ where: { id: request.wineId } });
      if (!wine) {
        throw new Error('Wine not found');
      }

      // Get collection
      const collection = await prisma.nFTCollection.findUnique({ where: { id: request.collectionId } });
      if (!collection) {
        throw new Error('NFT collection not found');
      }

      // Generate digital certificate
      const digitalCertificate = this.generateDigitalCertificate(wine, request.digitalCertificate);

      // Mint NFT on blockchain
      const mintResult = await blockchainService.mintNFT({
        contractAddress: collection.contractAddress,
        recipientAddress: request.recipientAddress,
        metadata: request.metadata,
        blockchain: collection.blockchain as 'ethereum' | 'polygon' | 'solana'
      });

      // Create NFT record
      const nft = await prisma.wineNFT.create({
        data: {
          wineId: request.wineId,
          collectionId: request.collectionId,
          tokenId: mintResult.tokenId,
          contractAddress: collection.contractAddress,
          blockchain: collection.blockchain,
          ownerAddress: request.recipientAddress,
          transactionHash: mintResult.transactionHash,
          metadata: request.metadata as any,
          digitalCertificate: digitalCertificate as any,
          mintedAt: new Date(),
          isActive: true
        },
        include: {
          wine: true,
          collection: true
        }
      });

      // Update collection minted count
      await prisma.nFTCollection.update({
        where: { id: request.collectionId },
        data: {
          mintedCount: {
            increment: 1
          }
        }
      });

      return this.mapToWineNFT(nft);
    } catch (error) {
      logger.error('Error minting NFT:', error);
      throw new Error('Failed to mint NFT');
    }
  }

  async verifyNFTOwnership(tokenId: string, ownerAddress: string): Promise<boolean> {
    try {
      const nft = await prisma.wineNFT.findFirst({
        where: {
          tokenId,
          ownerAddress: {
            equals: ownerAddress,
            mode: 'insensitive'
          }
        }
      });

      if (!nft) return false;

      // Verify on blockchain
      const isOwner = await blockchainService.verifyOwnership(
        nft.contractAddress,
        tokenId,
        ownerAddress
      );

      return isOwner;
    } catch (error) {
      logger.error('Error verifying NFT ownership:', error);
      return false;
    }
  }

  async getTransactionStatus(transactionId: string): Promise<BlockchainTransaction | null> {
    try {
      const transaction = await prisma.blockchainTransaction.findUnique({
        where: { id: transactionId }
      });

      if (!transaction) return null;

      // Check blockchain status if pending
      if (transaction.status === 'pending' && transaction.transactionHash) {
        const blockchainStatus = await blockchainService.getTransactionStatus(
          transaction.transactionHash,
          transaction.blockchain
        );

        if (blockchainStatus.status !== transaction.status) {
          await prisma.blockchainTransaction.update({
            where: { id: transactionId },
            data: {
              status: blockchainStatus.status,
              blockNumber: blockchainStatus.blockNumber || null,
              confirmations: blockchainStatus.confirmations,
              gasUsed: blockchainStatus.gasUsed || null
            }
          });

          return {
            ...transaction,
            status: blockchainStatus.status,
            blockNumber: blockchainStatus.blockNumber,
            confirmations: blockchainStatus.confirmations,
            gasUsed: blockchainStatus.gasUsed
          } as BlockchainTransaction;
        }
      }

      return transaction as BlockchainTransaction;
    } catch (error) {
      logger.error('Error getting transaction status:', error);
      throw new Error('Failed to get transaction status');
    }
  }

  private generateDigitalCertificate(wine: any, certificateData: Partial<DigitalCertificate>): DigitalCertificate {
    return {
      certificateId: `CERT-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      wineDetails: {
        name: wine.name,
        producer: wine.producer,
        vintage: wine.vintage,
        region: wine.region,
        ...(certificateData.wineDetails?.bottleNumber && { bottleNumber: certificateData.wineDetails.bottleNumber }),
        ...(certificateData.wineDetails?.totalBottles && { totalBottles: certificateData.wineDetails.totalBottles })
      },
      authenticity: {
        verifiedBy: certificateData.authenticity?.verifiedBy || 'Luxury Wine Platform',
        verificationDate: new Date(),
        provenanceHash: this.generateProvenanceHash(wine)
      },
      storage: certificateData.storage || {
        facility: 'Premium Wine Storage Facility',
        conditions: 'Temperature controlled, humidity optimized',
        insuranceValue: wine.price?.usd || 0
      }
    };
  }

  private generateProvenanceHash(wine: any): string {
    const data = `${wine.id}-${wine.name}-${wine.producer}-${wine.vintage}-${Date.now()}`;
    return Buffer.from(data).toString('base64');
  }

  private mapToNFTCollection(collection: any): NFTCollection {
    return {
      id: collection.id,
      name: collection.name,
      description: collection.description,
      contractAddress: collection.contractAddress,
      blockchain: collection.blockchain,
      totalSupply: collection.totalSupply,
      mintedCount: collection.mintedCount,
      floorPrice: collection.floorPrice,
      coverImage: collection.coverImage,
      isActive: collection.isActive,
      createdAt: collection.createdAt
    };
  }

  private mapToWineNFT(nft: any): WineNFT {
    return {
      id: nft.id,
      wineId: nft.wineId,
      tokenId: nft.tokenId,
      contractAddress: nft.contractAddress,
      blockchain: nft.blockchain,
      ownerAddress: nft.ownerAddress,
      mintedAt: nft.mintedAt,
      transactionHash: nft.transactionHash,
      metadata: nft.metadata,
      digitalCertificate: nft.digitalCertificate,
      isActive: nft.isActive,
      createdAt: nft.createdAt,
      updatedAt: nft.updatedAt
    };
  }
}

export const nftService = new NFTService();