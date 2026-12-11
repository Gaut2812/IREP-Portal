"""Register V2 tables once on the application's shared metadata."""
from core.database import Base
import models.schema  # register referenced tables
from services.v2_foundation import Foundation

foundation = Foundation(Base.metadata)
