import { PrismaClient } from '@prisma/client'
import { 
  Wine, 
  CreateWineRequest, 
  UpdateWineRequest, 
  WineFilters, 
  WineSearchParams, 
  WineListResponse,
  WineDetailResponse,
  WineCategory,
  Currency
} from '../types/product'
import { AppError } from '../middleware/joi-validation'
import { logger } from '../utils/logger'

export class ProductService {
  private prisma: PrismaClient

  constructor() {
    this.prisma = new PrismaClient()
  }

  /**
   * Get all wines with filtering and pagination
   */
  async getWines(params: WineSearchParams): Promise<WineListResponse> {
    try {
      const {
        page = 1,
        limit = 20,
        sortBy = 'createdAt',
        sortOrder = 'desc',
        ...filters
      } = params

      const skip = (page - 1) * limit
      const where = this.buildWhereClause(filters)
      const orderBy = this.buildOrderByClause(sortBy, sortOrder)

      const [wines, total] = await Promise.all([
        this.prisma.wine.findMany({
          where,
          skip,
          take: limit,
          orderBy,
          include: {
            prices: {
              where: { isActive: true }
            },
            inventory: true,
            images: {
              orderBy: { sortOrder: 'asc' }
            },
            specifications: true,
            reviews: {
              select: {
                rating: true
              }
            }
          }
        }),
        this.prisma.wine.count({ where })
      ])

      const totalPages = Math.ceil(total / limit)

      return {
        wines: wines.map(this.transformWineData),
        total,
        page,
        limit,
        totalPages,
        hasNext: page < totalPages,
        hasPrev: page > 1
      }
    } catch (error) {
      logger.error('Error fetching wines:', error)
      throw new AppError('Failed to fetch wines', 500)
    }
  }

  /**
   * Get wine by ID with detailed information
   */
  async getWineById(id: string): Promise<WineDetailResponse> {
    try {
      const wine = await this.prisma.wine.findUnique({
        where: { id },
        include: {
          prices: {
            where: { isActive: true }
          },
          inventory: true,
          images: {
            orderBy: { sortOrder: 'asc' }
          },
          specifications: true,
          reviews: {
            include: {
              user: {
                select: {
                  firstName: true,
                  lastName: true
                }
              }
            },
            orderBy: { createdAt: 'desc' }
          },
          nfts: true
        }
      })

      if (!wine) {
        throw new AppError('Wine not found', 404)
      }

      // Get related wines (same category, different wines)
      const relatedWines = await this.prisma.wine.findMany({
        where: {
          category: wine.category,
          id: { not: wine.id },
          isActive: true
        },
        take: 4,
        include: {
          prices: {
            where: { isActive: true }
          },
          images: {
            where: { isPrimary: true }
          }
        }
      })

      // Calculate average rating
      const averageRating = wine.reviews.length > 0
        ? wine.reviews.reduce((sum, review) => sum + review.rating, 0) / wine.reviews.length
        : 0

      return {
        ...this.transformWineData(wine),
        relatedWines: relatedWines.map(this.transformWineData),
        averageRating: Math.round(averageRating * 10) / 10,
        reviewCount: wine.reviews.length
      }
    } catch (error) {
      if (error instanceof AppError) throw error
      logger.error('Error fetching wine by ID:', error)
      throw new AppError('Failed to fetch wine', 500)
    }
  }

  /**
   * Create a new wine product
   */
  async createWine(data: CreateWineRequest): Promise<Wine> {
    try {
      const createData: any = {
        name: data.name,
        producer: data.producer,
        region: data.region,
        vintage: data.vintage,
        category: data.category,
        description: data.description,
        tastingNotes: data.tastingNotes || null,
        alcoholContent: data.alcoholContent,
        bottleSize: data.bottleSize,
        sku: data.sku,
        prices: {
          create: data.prices.map(price => ({
            currency: price.currency,
            price: price.price
          }))
        },
        inventory: {
          create: data.inventory.map(inv => ({
            quantity: inv.quantity,
            location: inv.location || 'main_warehouse'
          }))
        },
        images: {
          create: data.images
        }
      }

      if (data.specifications) {
        createData.specifications = {
          create: data.specifications
        }
      }

      const wine = await this.prisma.wine.create({
        data: createData,
        include: {
          prices: {
            where: { isActive: true }
          },
          inventory: true,
          images: {
            orderBy: { sortOrder: 'asc' }
          },
          specifications: true
        }
      })

      logger.info(`Wine created: ${wine.id}`)
      return this.transformWineData(wine)
    } catch (error) {
      logger.error('Error creating wine:', error)
      throw new AppError('Failed to create wine', 500)
    }
  }

  /**
   * Update wine product
   */
  async updateWine(id: string, data: UpdateWineRequest): Promise<Wine> {
    try {
      const existingWine = await this.prisma.wine.findUnique({
        where: { id }
      })

      if (!existingWine) {
        throw new AppError('Wine not found', 404)
      }

      const updateData: any = {}
      if (data.name !== undefined) updateData.name = data.name
      if (data.producer !== undefined) updateData.producer = data.producer
      if (data.region !== undefined) updateData.region = data.region
      if (data.vintage !== undefined) updateData.vintage = data.vintage
      if (data.category !== undefined) updateData.category = data.category
      if (data.description !== undefined) updateData.description = data.description
      if (data.tastingNotes !== undefined) updateData.tastingNotes = data.tastingNotes
      if (data.alcoholContent !== undefined) updateData.alcoholContent = data.alcoholContent
      if (data.bottleSize !== undefined) updateData.bottleSize = data.bottleSize
      if (data.sku !== undefined) updateData.sku = data.sku
      if (data.isActive !== undefined) updateData.isActive = data.isActive
      if (data.isFeatured !== undefined) updateData.isFeatured = data.isFeatured
      if (data.isNftAvailable !== undefined) updateData.isNftAvailable = data.isNftAvailable

      const wine = await this.prisma.wine.update({
        where: { id },
        data: updateData,
        include: {
          prices: {
            where: { isActive: true }
          },
          inventory: true,
          images: {
            orderBy: { sortOrder: 'asc' }
          },
          specifications: true
        }
      })

      logger.info(`Wine updated: ${wine.id}`)
      return this.transformWineData(wine)
    } catch (error) {
      if (error instanceof AppError) throw error
      logger.error('Error updating wine:', error)
      throw new AppError('Failed to update wine', 500)
    }
  }

  /**
   * Delete wine product
   */
  async deleteWine(id: string): Promise<void> {
    try {
      const existingWine = await this.prisma.wine.findUnique({
        where: { id }
      })

      if (!existingWine) {
        throw new AppError('Wine not found', 404)
      }

      await this.prisma.wine.delete({
        where: { id }
      })

      logger.info(`Wine deleted: ${id}`)
    } catch (error) {
      if (error instanceof AppError) throw error
      logger.error('Error deleting wine:', error)
      throw new AppError('Failed to delete wine', 500)
    }
  }

  /**
   * Search wines with full-text search and pagination
   */
  async searchWines(query: string, params: WineSearchParams = {}): Promise<WineListResponse> {
    try {
      const {
        page = 1,
        limit = 20,
        sortBy = 'createdAt',
        sortOrder = 'desc',
        ...filters
      } = params

      const skip = (page - 1) * limit
      const baseWhere = this.buildWhereClause(filters)
      
      // Build search conditions
      const searchConditions = query.trim() ? {
        OR: [
          { name: { contains: query, mode: 'insensitive' as const } },
          { producer: { contains: query, mode: 'insensitive' as const } },
          { region: { contains: query, mode: 'insensitive' as const } },
          { description: { contains: query, mode: 'insensitive' as const } },
          { tastingNotes: { contains: query, mode: 'insensitive' as const } },
          { sku: { contains: query, mode: 'insensitive' as const } },
          {
            specifications: {
              grapeVariety: {
                hasSome: query.split(' ').map(term => term.toLowerCase())
              }
            }
          }
        ]
      } : {}

      const where = {
        ...baseWhere,
        ...searchConditions
      }

      const orderBy = this.buildOrderByClause(sortBy, sortOrder)

      const [wines, total] = await Promise.all([
        this.prisma.wine.findMany({
          where,
          skip,
          take: limit,
          orderBy,
          include: {
            prices: {
              where: { isActive: true }
            },
            inventory: true,
            images: {
              orderBy: { sortOrder: 'asc' }
            },
            specifications: true,
            reviews: {
              select: {
                rating: true
              }
            }
          }
        }),
        this.prisma.wine.count({ where })
      ])

      const totalPages = Math.ceil(total / limit)

      return {
        wines: wines.map(this.transformWineData),
        total,
        page,
        limit,
        totalPages,
        hasNext: page < totalPages,
        hasPrev: page > 1
      }
    } catch (error) {
      logger.error('Error searching wines:', error)
      throw new AppError('Failed to search wines', 500)
    }
  }

  /**
   * Get search suggestions for autocomplete
   */
  async getSearchSuggestions(query: string, limit: number = 10): Promise<{
    wines: Array<{ id: string; name: string; producer: string; region: string }>;
    producers: string[];
    regions: string[];
  }> {
    try {
      if (!query.trim()) {
        return { wines: [], producers: [], regions: [] }
      }

      const searchQuery = query.trim()

      // Get wine suggestions
      const wines = await this.prisma.wine.findMany({
        where: {
          isActive: true,
          OR: [
            { name: { contains: searchQuery, mode: 'insensitive' as const } },
            { producer: { contains: searchQuery, mode: 'insensitive' as const } },
            { region: { contains: searchQuery, mode: 'insensitive' as const } }
          ]
        },
        select: {
          id: true,
          name: true,
          producer: true,
          region: true
        },
        take: limit,
        orderBy: { name: 'asc' }
      })

      // Get unique producers matching the query
      const producers = await this.prisma.wine.findMany({
        where: {
          isActive: true,
          producer: { contains: searchQuery, mode: 'insensitive' as const }
        },
        select: { producer: true },
        distinct: ['producer'],
        take: 5,
        orderBy: { producer: 'asc' }
      })

      // Get unique regions matching the query
      const regions = await this.prisma.wine.findMany({
        where: {
          isActive: true,
          region: { contains: searchQuery, mode: 'insensitive' as const }
        },
        select: { region: true },
        distinct: ['region'],
        take: 5,
        orderBy: { region: 'asc' }
      })

      return {
        wines,
        producers: producers.map(p => p.producer),
        regions: regions.map(r => r.region)
      }
    } catch (error) {
      logger.error('Error getting search suggestions:', error)
      throw new AppError('Failed to get search suggestions', 500)
    }
  }

  /**
   * Get filter options for the frontend
   */
  async getFilterOptions(): Promise<{
    regions: string[];
    producers: string[];
    vintages: { min: number; max: number };
    priceRanges: { currency: string; min: number; max: number }[];
  }> {
    try {
      // Get unique regions
      const regions = await this.prisma.wine.findMany({
        where: { isActive: true },
        select: { region: true },
        distinct: ['region'],
        orderBy: { region: 'asc' }
      })

      // Get unique producers
      const producers = await this.prisma.wine.findMany({
        where: { isActive: true },
        select: { producer: true },
        distinct: ['producer'],
        orderBy: { producer: 'asc' }
      })

      // Get vintage range
      const vintageStats = await this.prisma.wine.aggregate({
        where: { isActive: true },
        _min: { vintage: true },
        _max: { vintage: true }
      })

      // Get price ranges by currency
      const priceStats = await this.prisma.winePrice.groupBy({
        by: ['currency'],
        where: { isActive: true },
        _min: { price: true },
        _max: { price: true }
      })

      return {
        regions: regions.map(r => r.region),
        producers: producers.map(p => p.producer),
        vintages: {
          min: vintageStats._min.vintage || new Date().getFullYear() - 50,
          max: vintageStats._max.vintage || new Date().getFullYear()
        },
        priceRanges: priceStats.map(stat => ({
          currency: stat.currency,
          min: parseFloat(stat._min.price?.toString() || '0'),
          max: parseFloat(stat._max.price?.toString() || '0')
        }))
      }
    } catch (error) {
      logger.error('Error getting filter options:', error)
      throw new AppError('Failed to get filter options', 500)
    }
  }

  /**
   * Get wine categories with counts
   */
  async getCategories(): Promise<Array<{ category: WineCategory; count: number }>> {
    try {
      const categories = await this.prisma.wine.groupBy({
        by: ['category'],
        where: { isActive: true },
        _count: {
          id: true
        }
      })

      return categories.map(cat => ({
        category: cat.category as WineCategory,
        count: cat._count.id
      }))
    } catch (error) {
      logger.error('Error fetching categories:', error)
      throw new AppError('Failed to fetch categories', 500)
    }
  }

  /**
   * Get featured wines
   */
  async getFeaturedWines(limit: number = 8): Promise<Wine[]> {
    try {
      const wines = await this.prisma.wine.findMany({
        where: {
          isFeatured: true,
          isActive: true
        },
        take: limit,
        include: {
          prices: {
            where: { isActive: true }
          },
          inventory: true,
          images: {
            where: { isPrimary: true }
          }
        },
        orderBy: { createdAt: 'desc' }
      })

      return wines.map(this.transformWineData)
    } catch (error) {
      logger.error('Error fetching featured wines:', error)
      throw new AppError('Failed to fetch featured wines', 500)
    }
  }

  /**
   * Build Prisma where clause from filters
   */
  private buildWhereClause(filters: WineFilters) {
    const where: any = { isActive: true }

    if (filters.category && filters.category.length > 0) {
      where.category = { in: filters.category }
    }

    if (filters.region && filters.region.length > 0) {
      where.region = { in: filters.region }
    }

    if (filters.producer && filters.producer.length > 0) {
      where.producer = { in: filters.producer }
    }

    if (filters.vintage) {
      where.vintage = {}
      if (filters.vintage.min) where.vintage.gte = filters.vintage.min
      if (filters.vintage.max) where.vintage.lte = filters.vintage.max
    }

    if (filters.price && filters.price.currency) {
      where.prices = {
        some: {
          currency: filters.price.currency,
          isActive: true,
          ...(filters.price.min && { price: { gte: filters.price.min } }),
          ...(filters.price.max && { price: { lte: filters.price.max } })
        }
      }
    }

    if (filters.featured !== undefined) {
      where.isFeatured = filters.featured
    }

    if (filters.availability !== undefined && filters.availability) {
      where.inventory = {
        some: {
          quantity: { gt: 0 }
        }
      }
    }

    return where
  }

  /**
   * Build Prisma orderBy clause
   */
  private buildOrderByClause(sortBy: string, sortOrder: 'asc' | 'desc') {
    switch (sortBy) {
      case 'name':
        return { name: sortOrder }
      case 'vintage':
        return { vintage: sortOrder }
      case 'price':
        return { createdAt: sortOrder } // Fallback since price sorting is complex
      case 'rating':
        return { createdAt: sortOrder } // Fallback since rating sorting is complex
      default:
        return { createdAt: sortOrder }
    }
  }

  /**
   * Transform Prisma wine data to Wine interface
   */
  private transformWineData(wine: any): Wine {
    return {
      id: wine.id,
      name: wine.name,
      producer: wine.producer,
      region: wine.region,
      vintage: wine.vintage,
      category: wine.category,
      description: wine.description,
      tastingNotes: wine.tastingNotes || undefined,
      alcoholContent: wine.alcoholContent,
      bottleSize: wine.bottleSize,
      sku: wine.sku,
      isActive: wine.isActive,
      isFeatured: wine.isFeatured,
      isNftAvailable: wine.isNftAvailable,
      createdAt: wine.createdAt,
      updatedAt: wine.updatedAt,
      prices: wine.prices?.map((price: any) => ({
        id: price.id,
        wineId: price.wineId,
        currency: price.currency,
        price: parseFloat(price.price.toString()),
        isActive: price.isActive,
        createdAt: price.createdAt,
        updatedAt: price.updatedAt
      })) || [],
      inventory: wine.inventory?.map((inv: any) => ({
        id: inv.id,
        wineId: inv.wineId,
        quantity: inv.quantity,
        reservedQty: inv.reservedQty,
        location: inv.location,
        lastRestocked: inv.lastRestocked,
        createdAt: inv.createdAt,
        updatedAt: inv.updatedAt
      })) || [],
      images: wine.images?.map((img: any) => ({
        id: img.id,
        wineId: img.wineId,
        url: img.url,
        altText: img.altText || undefined,
        isPrimary: img.isPrimary,
        sortOrder: img.sortOrder,
        createdAt: img.createdAt
      })) || [],
      specifications: wine.specifications ? {
        id: wine.specifications.id,
        wineId: wine.specifications.wineId,
        grapeVariety: wine.specifications.grapeVariety,
        servingTemp: wine.specifications.servingTemp || undefined,
        agingPotential: wine.specifications.agingPotential || undefined,
        foodPairing: wine.specifications.foodPairing || undefined,
        awards: wine.specifications.awards,
        createdAt: wine.specifications.createdAt,
        updatedAt: wine.specifications.updatedAt
      } : undefined,
      reviews: wine.reviews?.map((review: any) => ({
        id: review.id,
        userId: review.userId,
        wineId: review.wineId,
        rating: review.rating,
        title: review.title || undefined,
        comment: review.comment || undefined,
        isVerified: review.isVerified,
        createdAt: review.createdAt,
        updatedAt: review.updatedAt
      })) || [],
      nfts: wine.nfts?.map((nft: any) => ({
        id: nft.id,
        wineId: nft.wineId,
        tokenId: nft.tokenId,
        contractAddress: nft.contractAddress,
        blockchain: nft.blockchain,
        metadataUri: nft.metadataUri,
        ownerAddress: nft.ownerAddress || undefined,
        isForSale: nft.isForSale,
        price: nft.price ? parseFloat(nft.price.toString()) : undefined,
        createdAt: nft.createdAt,
        updatedAt: nft.updatedAt
      })) || []
    }
  }
}