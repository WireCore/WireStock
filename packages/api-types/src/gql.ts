/* eslint-disable */
import * as types from './graphql';
import type { TypedDocumentNode as DocumentNode } from '@graphql-typed-document-node/core';

/**
 * Map of all GraphQL operations in the project.
 *
 * This map has several performance disadvantages:
 * 1. It is not tree-shakeable, so it will include all operations in the project.
 * 2. It is not minifiable, so the string of a GraphQL query will be multiple times inside the bundle.
 * 3. It does not support dead code elimination, so it will add unused operations.
 *
 * Therefore it is highly recommended to use the babel or swc plugin for production.
 * Learn more about it here: https://the-guild.dev/graphql/codegen/plugins/presets/preset-client#reducing-bundle-size
 */
type Documents = {
    "\n\tfragment CopyProduct on Product {\n\t\tid\n\t\tname\n\t\tcategory\n\t\ttags\n\t\tbaseUnit\n\t\tmanufacturer\n\t\tmanufacturerNumber\n\t\tshelfLifeDays\n\t\topenedLifeDays\n\t\tcodes\n\t\tunits {\n\t\t\tid\n\t\t\tname\n\t\t\tfactor\n\t\t\tcodes\n\t\t}\n\t\timageUrl\n\t\twcpdProductId\n\t\tlabelCode\n\t\trevision\n\t}\n": typeof types.CopyProductFragmentDoc,
    "\n\tfragment CopyLocation on Location {\n\t\tid\n\t\tname\n\t\ttype\n\t\tmovable\n\t\timageUrl\n\t\tlabelCode\n\t\trevision\n\t\tparent {\n\t\t\tid\n\t\t}\n\t}\n": typeof types.CopyLocationFragmentDoc,
    "\n\tquery AppChanges($spaceId: ID!, $since: String) {\n\t\tchanges(spaceId: $spaceId, since: $since, movements: false) {\n\t\t\tcursor\n\t\t\thasMore\n\t\t\treload\n\t\t\tproducts {\n\t\t\t\t...CopyProduct\n\t\t\t}\n\t\t\tlocations {\n\t\t\t\t...CopyLocation\n\t\t\t}\n\t\t\tstockItems {\n\t\t\t\tid\n\t\t\t\texpiresOn\n\t\t\t\topenedOn\n\t\t\t\tquantity\n\t\t\t\tneedsReview\n\t\t\t\tupdatedAt\n\t\t\t\tproduct {\n\t\t\t\t\tid\n\t\t\t\t}\n\t\t\t\tlocation {\n\t\t\t\t\tid\n\t\t\t\t}\n\t\t\t}\n\t\t\tsettings {\n\t\t\t\tproductId\n\t\t\t\tminQuantity\n\t\t\t\treorderQuantity\n\t\t\t\treorderUnitId\n\t\t\t\tdefaultLocationId\n\t\t\t\trevision\n\t\t\t}\n\t\t\tdeletedProductIds\n\t\t\tdeletedLocationIds\n\t\t}\n\t}\n": typeof types.AppChangesDocument,
    "\n\tfragment CountedLine on CountLine {\n\t\tid\n\t\tproduct {\n\t\t\tid\n\t\t\tname\n\t\t\tbaseUnit\n\t\t}\n\t\tlocation {\n\t\t\tid\n\t\t\tname\n\t\t}\n\t\texpected\n\t\tcounted\n\t\trows {\n\t\t\texpiresOn\n\t\t\topenedOn\n\t\t\texpected\n\t\t\tcounted\n\t\t}\n\t\tentries {\n\t\t\tid\n\t\t\tquantity\n\t\t\tunitName\n\t\t\tunitQuantity\n\t\t\tcountedAt\n\t\t\tuser {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": typeof types.CountedLineFragmentDoc,
    "\n\tquery AppCounts($spaceId: ID!) {\n\t\tcountSessions(spaceId: $spaceId, openOnly: true) {\n\t\t\tid\n\t\t\tname\n\t\t\tstatus\n\t\t\trevision\n\t\t\tlocationIds\n\t\t\tlines(countedOnly: true) {\n\t\t\t\t...CountedLine\n\t\t\t}\n\t\t}\n\t}\n": typeof types.AppCountsDocument,
    "\n\tmutation AppCountLine($input: CountLineInput!) {\n\t\tcountLine(input: $input) {\n\t\t\t...CountedLine\n\t\t}\n\t}\n": typeof types.AppCountLineDocument,
    "\n\tmutation AppSubmitCount($id: ID!, $revision: Int!) {\n\t\tsubmitCount(id: $id, revision: $revision) {\n\t\t\tid\n\t\t\tstatus\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.AppSubmitCountDocument,
    "\n\tquery AppFindProducts($spaceId: ID!, $search: String!) {\n\t\tproducts(spaceId: $spaceId, search: $search, take: 20) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\timageUrl\n\t\t}\n\t}\n": typeof types.AppFindProductsDocument,
    "\n\tquery AppLabelTarget($kind: LabelKind!, $code: String!) {\n\t\tlabelTarget(kind: $kind, code: $code) {\n\t\t\tlocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tmovable\n\t\t\t\tpath {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t}\n\t\t\t}\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tspaces {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": typeof types.AppLabelTargetDocument,
    "\n\tquery AppMe {\n\t\tme {\n\t\t\tid\n\t\t\tname\n\t\t\temail\n\t\t\tlocale\n\t\t\torganizations {\n\t\t\t\torganization {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n": typeof types.AppMeDocument,
    "\n\tquery AppProduct($spaceId: ID!, $id: ID!) {\n\t\tproduct(spaceId: $spaceId, id: $id) {\n\t\t\t...CopyProduct\n\t\t}\n\t}\n": typeof types.AppProductDocument,
    "\n\tmutation AppUpdateProduct(\n\t\t$spaceId: ID!\n\t\t$id: ID!\n\t\t$input: UpdateProductInput!\n\t) {\n\t\tupdateProduct(spaceId: $spaceId, id: $id, input: $input) {\n\t\t\t...CopyProduct\n\t\t}\n\t}\n": typeof types.AppUpdateProductDocument,
    "\n\tfragment CopySetting on ProductSpaceSetting {\n\t\tproductId\n\t\tminQuantity\n\t\treorderQuantity\n\t\treorderUnitId\n\t\tdefaultLocationId\n\t\trevision\n\t}\n": typeof types.CopySettingFragmentDoc,
    "\n\tmutation AppSetProductSetting(\n\t\t$spaceId: ID!\n\t\t$id: ID!\n\t\t$input: ProductSettingInput!\n\t) {\n\t\tsetProductSetting(spaceId: $spaceId, productId: $id, input: $input) {\n\t\t\t...CopySetting\n\t\t}\n\t}\n": typeof types.AppSetProductSettingDocument,
    "\n\tquery AppProductSetting($spaceId: ID!, $id: ID!) {\n\t\tproductSetting(spaceId: $spaceId, productId: $id) {\n\t\t\t...CopySetting\n\t\t}\n\t}\n": typeof types.AppProductSettingDocument,
    "\n\tquery AppKeptProduct($spaceId: ID!, $id: ID!) {\n\t\tproductChanges(spaceId: $spaceId, productId: $id) {\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": typeof types.AppKeptProductDocument,
    "\n\tquery AppProductChanges($spaceId: ID!, $id: ID!) {\n\t\tproductChanges(spaceId: $spaceId, productId: $id) {\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tcategory\n\t\t\t\tshelfLifeDays\n\t\t\t\topenedLifeDays\n\t\t\t}\n\t\t\tfields {\n\t\t\t\tfield\n\t\t\t\tperson\n\t\t\t\tat\n\t\t\t}\n\t\t}\n\t\tproductSetting(spaceId: $spaceId, productId: $id) {\n\t\t\tminQuantity\n\t\t}\n\t}\n": typeof types.AppProductChangesDocument,
    "\n\tquery AppLookupCode($spaceId: ID!, $code: String!) {\n\t\tlookupCode(spaceId: $spaceId, code: $code) {\n\t\t\texistsInCatalog\n\t\t\tproduct {\n\t\t\t\t...CopyProduct\n\t\t\t}\n\t\t\tunit {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t}\n\t\t\tsuggestion {\n\t\t\t\tname\n\t\t\t\tmanufacturer\n\t\t\t\tgtin\n\t\t\t\twcpdProductId\n\t\t\t}\n\t\t}\n\t}\n": typeof types.AppLookupCodeDocument,
    "\n\tmutation AppCreateProduct($spaceId: ID!, $input: CreateProductInput!) {\n\t\tcreateProduct(spaceId: $spaceId, input: $input) {\n\t\t\t...CopyProduct\n\t\t}\n\t}\n": typeof types.AppCreateProductDocument,
    "\n\tquery AppPushPreferences {\n\t\tmyPushPreferences {\n\t\t\tshopping\n\t\t\tminStock\n\t\t}\n\t}\n": typeof types.AppPushPreferencesDocument,
    "\n\tmutation AppUpdatePush($input: UpdatePushPreferencesInput!) {\n\t\tupdatePushPreferences(input: $input) {\n\t\t\tshopping\n\t\t\tminStock\n\t\t}\n\t}\n": typeof types.AppUpdatePushDocument,
    "\n\tmutation AppRegisterPush($token: String!) {\n\t\tregisterPushToken(token: $token)\n\t}\n": typeof types.AppRegisterPushDocument,
    "\n\tmutation AppUnregisterPush {\n\t\tunregisterPushToken\n\t}\n": typeof types.AppUnregisterPushDocument,
    "\n\tquery AppSpaces($organizationId: ID) {\n\t\tspaces(organizationId: $organizationId) {\n\t\t\tid\n\t\t\tname\n\t\t\tmode\n\t\t\tmodules\n\t\t\tmyRole\n\t\t\treadOnlyReason\n\t\t\towner {\n\t\t\t\tkind\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": typeof types.AppSpacesDocument,
    "\n\tquery AppSpace($id: ID!) {\n\t\tspace(id: $id) {\n\t\t\tid\n\t\t\tname\n\t\t\ttimezone\n\t\t\tmode\n\t\t\tmodules\n\t\t\tmyRole\n\t\t\treadOnlyReason\n\t\t\towner {\n\t\t\t\tkind\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": typeof types.AppSpaceDocument,
    "\n\tquery AppLocations($spaceId: ID!) {\n\t\tlocations(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tname\n\t\t\tparent {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t}\n": typeof types.AppLocationsDocument,
    "\n\tquery AppStock(\n\t\t$spaceId: ID!\n\t\t$locationId: ID\n\t\t$search: String\n\t\t$expiringWithinDays: Int\n\t) {\n\t\tstock(\n\t\t\tspaceId: $spaceId\n\t\t\tlocationId: $locationId\n\t\t\tsearch: $search\n\t\t\texpiringWithinDays: $expiringWithinDays\n\t\t) {\n\t\t\t...StockRow\n\t\t}\n\t}\n": typeof types.AppStockDocument,
    "\n\tquery AppLowStock($spaceId: ID!) {\n\t\tlowStock(spaceId: $spaceId) {\n\t\t\tonHand\n\t\t\tminQuantity\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t\timageUrl\n\t\t\t}\n\t\t}\n\t}\n": typeof types.AppLowStockDocument,
    "\n\tfragment StockRow on StockItem {\n\t\tid\n\t\texpiresOn\n\t\topenedOn\n\t\tquantity\n\t\tneedsReview\n\t\tupdatedAt\n\t\tproduct {\n\t\t\tid\n\t\t\tname\n\t\t\tbaseUnit\n\t\t\timageUrl\n\t\t}\n\t\tlocation {\n\t\t\tid\n\t\t\tname\n\t\t}\n\t}\n": typeof types.StockRowFragmentDoc,
    "\n\tmutation AppBook($input: BookingInput!) {\n\t\tbook(input: $input) {\n\t\t\tstockItems {\n\t\t\t\t...StockRow\n\t\t\t}\n\t\t}\n\t}\n": typeof types.AppBookDocument,
    "\n\tquery AppShopping($spaceId: ID!) {\n\t\tshoppingList(spaceId: $spaceId, includeChecked: true) {\n\t\t\tid\n\t\t\tname\n\t\t\tquantity\n\t\t\tnote\n\t\t\tunit\n\t\t\tcheckedAt\n\t\t\trevision\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t\tshelfLifeDays\n\t\t\t\tunits {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tfactor\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n": typeof types.AppShoppingDocument,
    "\n\tmutation AppAddShopping($input: AddShoppingItemInput!) {\n\t\taddShoppingItem(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": typeof types.AppAddShoppingDocument,
    "\n\tmutation AppCheckShopping($input: CheckShoppingItemInput!) {\n\t\tcheckShoppingItem(input: $input) {\n\t\t\tid\n\t\t\tbookedStockItems {\n\t\t\t\t...StockRow\n\t\t\t}\n\t\t}\n\t}\n": typeof types.AppCheckShoppingDocument,
    "\n\tquery AppOpenLines($spaceId: ID!) {\n\t\tshoppingList(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tsource\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.AppOpenLinesDocument,
    "\n\tmutation AppAlmostEmpty($spaceId: ID!, $productId: ID!) {\n\t\tmarkAlmostEmpty(spaceId: $spaceId, productId: $productId) {\n\t\t\tid\n\t\t\tsource\n\t\t\tcreatedById\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.AppAlmostEmptyDocument,
    "\n\tmutation AppRemoveShopping($id: ID!) {\n\t\tremoveShoppingItem(id: $id)\n\t}\n": typeof types.AppRemoveShoppingDocument,
    "\n\tmutation AppCreateLocation($input: CreateLocationInput!) {\n\t\tcreateLocation(input: $input) {\n\t\t\t...CopyLocation\n\t\t}\n\t}\n": typeof types.AppCreateLocationDocument,
    "\n\tmutation AppMoveLocation($input: MoveLocationInput!) {\n\t\tmoveLocation(input: $input) {\n\t\t\t...CopyLocation\n\t\t}\n\t}\n": typeof types.AppMoveLocationDocument,
    "\n\tquery AppSettings {\n\t\tmySettings {\n\t\t\texpiryDays\n\t\t}\n\t}\n": typeof types.AppSettingsDocument,
    "\n\tquery AuditLog($spaceId: ID!, $filter: AuditFilter, $cursor: String) {\n\t\tauditLog(spaceId: $spaceId, filter: $filter, cursor: $cursor) {\n\t\t\tcursor\n\t\t\tsince\n\t\t\tpeople {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tentries {\n\t\t\t\tid\n\t\t\t\tat\n\t\t\t\tpersonId\n\t\t\t\tperson\n\t\t\t\tchanged\n\t\t\t\twhat\n\t\t\t}\n\t\t}\n\t}\n": typeof types.AuditLogDocument,
    "\n\tquery Catalog($spaceId: ID!, $search: String) {\n\t\tproducts(spaceId: $spaceId, search: $search) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\twcpdProductId\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.CatalogDocument,
    "\n\tquery CatalogProduct($spaceId: ID!, $id: ID!) {\n\t\tproduct(spaceId: $spaceId, id: $id) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\twcpdProductId\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.CatalogProductDocument,
    "\n\tquery LookupCode($spaceId: ID!, $code: String!) {\n\t\tlookupCode(spaceId: $spaceId, code: $code) {\n\t\t\texistsInCatalog\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t\tshelfLifeDays\n\t\t\t\timageUrl\n\t\t\t\tunits {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tfactor\n\t\t\t\t}\n\t\t\t}\n\t\t\tunit {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t}\n\t\t\tsuggestion {\n\t\t\t\tname\n\t\t\t\tmanufacturer\n\t\t\t\tgtin\n\t\t\t\twcpdProductId\n\t\t\t\timageUrl\n\t\t\t}\n\t\t}\n\t}\n": typeof types.LookupCodeDocument,
    "\n\tquery ProductDatabase(\n\t\t$spaceId: ID!\n\t\t$search: String!\n\t\t$includeKnown: Boolean\n\t) {\n\t\tsearchProductDatabase(\n\t\t\tspaceId: $spaceId\n\t\t\tsearch: $search\n\t\t\tincludeKnown: $includeKnown\n\t\t) {\n\t\t\tname\n\t\t\tmanufacturer\n\t\t\tgtin\n\t\t\twcpdProductId\n\t\t\timageUrl\n\t\t}\n\t}\n": typeof types.ProductDatabaseDocument,
    "\n\tquery ProductOpenedDays($spaceId: ID!, $id: ID!) {\n\t\tproduct(spaceId: $spaceId, id: $id) {\n\t\t\tid\n\t\t\topenedLifeDays\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.ProductOpenedDaysDocument,
    "\n\tmutation UpdateProduct(\n\t\t$spaceId: ID!\n\t\t$id: ID!\n\t\t$input: UpdateProductInput!\n\t) {\n\t\tupdateProduct(spaceId: $spaceId, id: $id, input: $input) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.UpdateProductDocument,
    "\n\tmutation AddProductCode(\n\t\t$spaceId: ID!\n\t\t$id: ID!\n\t\t$code: String!\n\t\t$unitId: ID\n\t) {\n\t\taddProductCode(\n\t\t\tspaceId: $spaceId\n\t\t\tid: $id\n\t\t\tcode: $code\n\t\t\tunitId: $unitId\n\t\t) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.AddProductCodeDocument,
    "\n\tmutation RemoveProductCode($spaceId: ID!, $id: ID!, $code: String!) {\n\t\tremoveProductCode(spaceId: $spaceId, id: $id, code: $code) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.RemoveProductCodeDocument,
    "\n\tmutation AddProductUnit(\n\t\t$spaceId: ID!\n\t\t$productId: ID!\n\t\t$input: AddProductUnitInput!\n\t) {\n\t\taddProductUnit(\n\t\t\tspaceId: $spaceId\n\t\t\tproductId: $productId\n\t\t\tinput: $input\n\t\t) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.AddProductUnitDocument,
    "\n\tmutation RemoveProductUnit($spaceId: ID!, $productId: ID!, $unitId: ID!) {\n\t\tremoveProductUnit(\n\t\t\tspaceId: $spaceId\n\t\t\tproductId: $productId\n\t\t\tunitId: $unitId\n\t\t) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.RemoveProductUnitDocument,
    "\n\tquery ProductSetting($spaceId: ID!, $productId: ID!) {\n\t\tproductSetting(spaceId: $spaceId, productId: $productId) {\n\t\t\tproductId\n\t\t\tminQuantity\n\t\t\treorderQuantity\n\t\t\treorderUnitId\n\t\t\tdefaultLocationId\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.ProductSettingDocument,
    "\n\tmutation SetProductSetting(\n\t\t$spaceId: ID!\n\t\t$productId: ID!\n\t\t$input: ProductSettingInput!\n\t) {\n\t\tsetProductSetting(\n\t\t\tspaceId: $spaceId\n\t\t\tproductId: $productId\n\t\t\tinput: $input\n\t\t) {\n\t\t\tproductId\n\t\t\tminQuantity\n\t\t\treorderQuantity\n\t\t\treorderUnitId\n\t\t\tdefaultLocationId\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.SetProductSettingDocument,
    "\n\tmutation SetProductImage($spaceId: ID!, $id: ID!, $fileId: ID!) {\n\t\tsetProductImage(spaceId: $spaceId, id: $id, fileId: $fileId) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.SetProductImageDocument,
    "\n\tmutation LinkProduct($spaceId: ID!, $id: ID!, $input: LinkProductInput!) {\n\t\tlinkProductToWcpd(spaceId: $spaceId, id: $id, input: $input) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\twcpdProductId\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.LinkProductDocument,
    "\n\tquery MergePreview($spaceId: ID!, $keepId: ID!, $dropId: ID!) {\n\t\tmergePreview(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) {\n\t\t\tkeep {\n\t\t\t\tproduct {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tbaseUnit\n\t\t\t\t}\n\t\t\t\tstock\n\t\t\t\tcodes\n\t\t\t\tmovements\n\t\t\t}\n\t\t\tdrop {\n\t\t\t\tproduct {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tbaseUnit\n\t\t\t\t}\n\t\t\t\tstock\n\t\t\t\tcodes\n\t\t\t\tmovements\n\t\t\t}\n\t\t\tresult {\n\t\t\t\tproduct {\n\t\t\t\t\tbaseUnit\n\t\t\t\t}\n\t\t\t\tstock\n\t\t\t\tcodes\n\t\t\t\tmovements\n\t\t\t}\n\t\t}\n\t}\n": typeof types.MergePreviewDocument,
    "\n\tmutation MergeProducts($spaceId: ID!, $keepId: ID!, $dropId: ID!) {\n\t\tmergeProducts(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) {\n\t\t\tid\n\t\t}\n\t}\n": typeof types.MergeProductsDocument,
    "\n\tmutation UpdateProducts(\n\t\t$spaceId: ID!\n\t\t$ids: [ID!]!\n\t\t$input: UpdateProductsInput!\n\t) {\n\t\tupdateProducts(spaceId: $spaceId, ids: $ids, input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": typeof types.UpdateProductsDocument,
    "\n\tmutation DeleteProduct($spaceId: ID!, $id: ID!, $revision: Int!) {\n\t\tdeleteProduct(spaceId: $spaceId, id: $id, revision: $revision)\n\t}\n": typeof types.DeleteProductDocument,
    "\n\tquery CountSessions($spaceId: ID!) {\n\t\tcountSessions(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tname\n\t\t\tstatus\n\t\t\tstartedAt\n\t\t\tcountedLines\n\t\t\ttotalLines\n\t\t\tcountedBy {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": typeof types.CountSessionsDocument,
    "\n\tquery CountSession($id: ID!) {\n\t\tcountSession(id: $id) {\n\t\t\tid\n\t\t\tname\n\t\t\tstatus\n\t\t\trevision\n\t\t\tlocationIds\n\t\t\tstartedAt\n\t\t\tsubmittedAt\n\t\t\tclosedAt\n\t\t\tclosedBy {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tcountedBy {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tcountedLines\n\t\t\ttotalLines\n\t\t\tdifferences\n\t\t\tlines {\n\t\t\t\tid\n\t\t\t\tproduct {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tbaseUnit\n\t\t\t\t\tunits {\n\t\t\t\t\t\tid\n\t\t\t\t\t\tname\n\t\t\t\t\t\tfactor\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t\tlocation {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t}\n\t\t\t\texpected\n\t\t\t\tcounted\n\t\t\t\tdifference\n\t\t\t\tcorrection\n\t\t\t\tskipped\n\t\t\t\trows {\n\t\t\t\t\texpiresOn\n\t\t\t\t\topenedOn\n\t\t\t\t\texpected\n\t\t\t\t\tcounted\n\t\t\t\t}\n\t\t\t\tentries {\n\t\t\t\t\tid\n\t\t\t\t\tquantity\n\t\t\t\t\tunitName\n\t\t\t\t\tunitQuantity\n\t\t\t\t\tcountedAt\n\t\t\t\t\tuser {\n\t\t\t\t\t\tid\n\t\t\t\t\t\tname\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n": typeof types.CountSessionDocument,
    "\n\tmutation StartCount($id: ID!, $spaceId: ID!, $locationIds: [ID!]!) {\n\t\tstartCount(id: $id, spaceId: $spaceId, locationIds: $locationIds) {\n\t\t\tid\n\t\t}\n\t}\n": typeof types.StartCountDocument,
    "\n\tmutation CountLine($input: CountLineInput!) {\n\t\tcountLine(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": typeof types.CountLineDocument,
    "\n\t\tmutation SubmitCount($id: ID!, $revision: Int!) {\n\t\t\tsubmitCount(id: $id, revision: $revision) {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t": typeof types.SubmitCountDocument,
    "\n\t\tmutation ReopenCount($id: ID!, $revision: Int!) {\n\t\t\treopenCount(id: $id, revision: $revision) {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t": typeof types.ReopenCountDocument,
    "\n\t\tmutation CloseCount($id: ID!, $revision: Int!) {\n\t\t\tcloseCount(id: $id, revision: $revision) {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t": typeof types.CloseCountDocument,
    "\n\t\tmutation CancelCount($id: ID!, $revision: Int!) {\n\t\t\tcancelCount(id: $id, revision: $revision) {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t": typeof types.CancelCountDocument,
    "\n\tquery ImportPreview(\n\t\t$spaceId: ID!\n\t\t$rows: [ImportRowInput!]!\n\t\t$createLocations: Boolean\n\t\t$locationId: ID\n\t\t$numberFormat: ImportNumberFormat\n\t) {\n\t\timportPreview(\n\t\t\tspaceId: $spaceId\n\t\t\trows: $rows\n\t\t\tcreateLocations: $createLocations\n\t\t\tlocationId: $locationId\n\t\t\tnumberFormat: $numberFormat\n\t\t) {\n\t\t\tproductsLeft\n\t\t\trows {\n\t\t\t\tline\n\t\t\t\taction\n\t\t\t\treason\n\t\t\t\tfield\n\t\t\t\tproductName\n\t\t\t\tbaseUnit\n\t\t\t\tlocationPath\n\t\t\t\tnewLocation\n\t\t\t\texpiresOn\n\t\t\t\topenedOn\n\t\t\t\tquantity\n\t\t\t\tstockNow\n\t\t\t\tstockKey\n\t\t\t\totherStock\n\t\t\t\tkept\n\t\t\t\tunchanged\n\t\t\t}\n\t\t}\n\t}\n": typeof types.ImportPreviewDocument,
    "\n\tmutation ImportRows($input: ImportRowsInput!) {\n\t\timportRows(input: $input) {\n\t\t\tline\n\t\t\toutcome\n\t\t\treason\n\t\t\tfield\n\t\t\tbooked\n\t\t}\n\t}\n": typeof types.ImportRowsDocument,
    "\n\tmutation Labels(\n\t\t$spaceId: ID!\n\t\t$kind: LabelKind!\n\t\t$ids: [ID!]!\n\t\t$first: Int\n\t) {\n\t\tlabels(spaceId: $spaceId, kind: $kind, ids: $ids, first: $first) {\n\t\t\tid\n\t\t\tname\n\t\t\tdetail\n\t\t\turl\n\t\t}\n\t}\n": typeof types.LabelsDocument,
    "\n\tquery LabelProducts($spaceId: ID!, $search: String, $skip: Int) {\n\t\tproducts(spaceId: $spaceId, search: $search, take: 200, skip: $skip) {\n\t\t\tid\n\t\t\tname\n\t\t}\n\t}\n": typeof types.LabelProductsDocument,
    "\n\tquery LabelTarget($kind: LabelKind!, $code: String!) {\n\t\tlabelTarget(kind: $kind, code: $code) {\n\t\t\tlocation {\n\t\t\t\tid\n\t\t\t}\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tspaces {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tmode\n\t\t\t}\n\t\t}\n\t}\n": typeof types.LabelTargetDocument,
    "\n\tquery Me {\n\t\tme {\n\t\t\tid\n\t\t\tname\n\t\t\temail\n\t\t\timage\n\t\t\tisInstanceAdmin\n\t\t\ttwoFactorEnabled\n\t\t\tprivateAccess\n\t\t\tlocale\n\t\t\torganizations {\n\t\t\t\trole\n\t\t\t\torganization {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tslug\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n": typeof types.MeDocument,
    "\n\tquery MySettings {\n\t\tmySettings {\n\t\t\texpiryDigest\n\t\t\texpiryDays\n\t\t}\n\t}\n": typeof types.MySettingsDocument,
    "\n\tmutation UpdateMySettings($input: UpdateMySettingsInput!) {\n\t\tupdateMySettings(input: $input) {\n\t\t\texpiryDigest\n\t\t\texpiryDays\n\t\t}\n\t}\n": typeof types.UpdateMySettingsDocument,
    "\n\tquery ShoppingList($spaceId: ID!, $includeChecked: Boolean) {\n\t\tshoppingList(spaceId: $spaceId, includeChecked: $includeChecked) {\n\t\t\tid\n\t\t\tname\n\t\t\tquantity\n\t\t\tnote\n\t\t\tunit\n\t\t\tsource\n\t\t\tonHand\n\t\t\tminQuantity\n\t\t\tcheckedAt\n\t\t\trevision\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t\tshelfLifeDays\n\t\t\t\tunits {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tfactor\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n": typeof types.ShoppingListDocument,
    "\n\tmutation AddShoppingItem($input: AddShoppingItemInput!) {\n\t\taddShoppingItem(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": typeof types.AddShoppingItemDocument,
    "\n\tmutation UpdateShoppingItem($id: ID!, $input: UpdateShoppingItemInput!) {\n\t\tupdateShoppingItem(id: $id, input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": typeof types.UpdateShoppingItemDocument,
    "\n\tquery LowStock($spaceId: ID!) {\n\t\tlowStock(spaceId: $spaceId) {\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t}\n\t\t\tonHand\n\t\t\tminQuantity\n\t\t\tsuggestedQuantity\n\t\t\tsuggestedUnit {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t}\n\t\t\tlocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": typeof types.LowStockDocument,
    "\n\tmutation CheckShoppingItem($input: CheckShoppingItemInput!) {\n\t\tcheckShoppingItem(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": typeof types.CheckShoppingItemDocument,
    "\n\tmutation UncheckShoppingItem($id: ID!) {\n\t\tuncheckShoppingItem(id: $id) {\n\t\t\tid\n\t\t}\n\t}\n": typeof types.UncheckShoppingItemDocument,
    "\n\tmutation RemoveShoppingItem($id: ID!) {\n\t\tremoveShoppingItem(id: $id)\n\t}\n": typeof types.RemoveShoppingItemDocument,
    "\n\tmutation ClearCheckedShoppingItems($spaceId: ID!) {\n\t\tclearCheckedShoppingItems(spaceId: $spaceId)\n\t}\n": typeof types.ClearCheckedShoppingItemsDocument,
    "\n\tquery Spaces($organizationId: ID) {\n\t\tspaces(organizationId: $organizationId) {\n\t\t\tid\n\t\t\tname\n\t\t\tmode\n\t\t\tmodules\n\t\t\ttimezone\n\t\t\towner {\n\t\t\t\tkind\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tmyRole\n\t\t\treadOnlyReason\n\t\t}\n\t}\n": typeof types.SpacesDocument,
    "\n\tquery Space($id: ID!) {\n\t\tspace(id: $id) {\n\t\t\tid\n\t\t\tname\n\t\t\tmode\n\t\t\tmodules\n\t\t\tlockedModules\n\t\t\tpausedModules\n\t\t\ttimezone\n\t\t\towner {\n\t\t\t\tkind\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tmyRole\n\t\t\treadOnlyReason\n\t\t}\n\t}\n": typeof types.SpaceDocument,
    "\n\tmutation CreateSpace($input: CreateSpaceInput!) {\n\t\tcreateSpace(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": typeof types.CreateSpaceDocument,
    "\n\tmutation UpdateSpace($id: ID!, $input: UpdateSpaceInput!) {\n\t\tupdateSpace(id: $id, input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": typeof types.UpdateSpaceDocument,
    "\n\tmutation DeleteSpace($id: ID!) {\n\t\tdeleteSpace(id: $id)\n\t}\n": typeof types.DeleteSpaceDocument,
    "\n\tquery SpaceGrants($spaceId: ID!) {\n\t\tspaceGrants(spaceId: $spaceId) {\n\t\t\tid\n\t\t\trole\n\t\t\tuser {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\temail\n\t\t\t}\n\t\t\tteam {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": typeof types.SpaceGrantsDocument,
    "\n\tquery SpaceInvites($spaceId: ID!) {\n\t\tspaceInvites(spaceId: $spaceId) {\n\t\t\tid\n\t\t\temail\n\t\t\trole\n\t\t\texpiresAt\n\t\t\tlink\n\t\t}\n\t}\n": typeof types.SpaceInvitesDocument,
    "\n\tmutation ShareSpace($spaceId: ID!, $input: ShareSpaceInput!) {\n\t\tshareSpace(spaceId: $spaceId, input: $input) {\n\t\t\tgrant {\n\t\t\t\tid\n\t\t\t}\n\t\t\tinvite {\n\t\t\t\tid\n\t\t\t\tlink\n\t\t\t}\n\t\t}\n\t}\n": typeof types.ShareSpaceDocument,
    "\n\tmutation UpdateSpaceGrant($id: ID!, $role: SpaceRole!) {\n\t\tupdateSpaceGrant(id: $id, role: $role) {\n\t\t\tid\n\t\t}\n\t}\n": typeof types.UpdateSpaceGrantDocument,
    "\n\tmutation RevokeSpaceGrant($id: ID!) {\n\t\trevokeSpaceGrant(id: $id)\n\t}\n": typeof types.RevokeSpaceGrantDocument,
    "\n\tmutation RevokeSpaceInvite($id: ID!) {\n\t\trevokeSpaceInvite(id: $id)\n\t}\n": typeof types.RevokeSpaceInviteDocument,
    "\n\tquery Locations($spaceId: ID!) {\n\t\tlocations(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tname\n\t\t\ttype\n\t\t\tmovable\n\t\t\timageUrl\n\t\t\trevision\n\t\t\tparent {\n\t\t\t\tid\n\t\t\t}\n\t\t\tpath {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": typeof types.LocationsDocument,
    "\n\tmutation CreateLocation($input: CreateLocationInput!) {\n\t\tcreateLocation(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": typeof types.CreateLocationDocument,
    "\n\tmutation UpdateLocation($id: ID!, $input: UpdateLocationInput!) {\n\t\tupdateLocation(id: $id, input: $input) {\n\t\t\tid\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.UpdateLocationDocument,
    "\n\tmutation DeleteLocation($id: ID!, $revision: Int!) {\n\t\tdeleteLocation(id: $id, revision: $revision)\n\t}\n": typeof types.DeleteLocationDocument,
    "\n\tmutation MoveLocation($input: MoveLocationInput!) {\n\t\tmoveLocation(input: $input) {\n\t\t\tid\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.MoveLocationDocument,
    "\n\tmutation SetLocationImage($id: ID!, $fileId: ID) {\n\t\tsetLocationImage(id: $id, fileId: $fileId) {\n\t\t\tid\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n": typeof types.SetLocationImageDocument,
    "\n\tquery Stock(\n\t\t$spaceId: ID!\n\t\t$locationId: ID\n\t\t$search: String\n\t\t$expiringWithinDays: Int\n\t\t$sort: StockSort\n\t) {\n\t\tstock(\n\t\t\tspaceId: $spaceId\n\t\t\tlocationId: $locationId\n\t\t\tsearch: $search\n\t\t\texpiringWithinDays: $expiringWithinDays\n\t\t\tsort: $sort\n\t\t) {\n\t\t\tid\n\t\t\texpiresOn\n\t\t\topenedOn\n\t\t\tquantity\n\t\t\tneedsReview\n\t\t\tupdatedAt\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tcategory\n\t\t\t\tbaseUnit\n\t\t\t\tshelfLifeDays\n\t\t\t\topenedLifeDays\n\t\t\t\tunits {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tfactor\n\t\t\t\t}\n\t\t\t}\n\t\t\tlocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": typeof types.StockDocument,
    "\n\tquery Products($spaceId: ID!, $search: String) {\n\t\tproducts(spaceId: $spaceId, search: $search) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tshelfLifeDays\n\t\t\timageUrl\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t}\n\t\t}\n\t}\n": typeof types.ProductsDocument,
    "\n\tquery StockTotals($spaceId: ID!, $search: String) {\n\t\tstockTotals(spaceId: $spaceId, search: $search) {\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t}\n\t\t\tquantity\n\t\t}\n\t}\n": typeof types.StockTotalsDocument,
    "\n\tquery ProductByCode($spaceId: ID!, $code: String!) {\n\t\tproductByCode(spaceId: $spaceId, code: $code) {\n\t\t\tid\n\t\t\tname\n\t\t\tbaseUnit\n\t\t\tshelfLifeDays\n\t\t}\n\t}\n": typeof types.ProductByCodeDocument,
    "\n\tmutation Book($input: BookingInput!) {\n\t\tbook(input: $input) {\n\t\t\tmovement {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t}\n": typeof types.BookDocument,
    "\n\tmutation MoveStock($input: MoveStockInput!) {\n\t\tmoveStock(input: $input) {\n\t\t\tmovements {\n\t\t\t\tid\n\t\t\t}\n\t\t\tskippedStockItemIds\n\t\t}\n\t}\n": typeof types.MoveStockDocument,
    "\n\tquery Movements(\n\t\t$spaceId: ID!\n\t\t$productId: ID\n\t\t$locationId: ID\n\t\t$userId: ID\n\t) {\n\t\tmovements(\n\t\t\tspaceId: $spaceId\n\t\t\tproductId: $productId\n\t\t\tlocationId: $locationId\n\t\t\tuserId: $userId\n\t\t) {\n\t\t\tid\n\t\t\ttype\n\t\t\tquantity\n\t\t\tunitName\n\t\t\tunitQuantity\n\t\t\texpiresOn\n\t\t\tnote\n\t\t\tuserId\n\t\t\tuser {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\toccurredAt\n\t\t\tcountSessionId\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t}\n\t\t\tfromLocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\ttoLocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tmovedLocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": typeof types.MovementsDocument,
    "\n\tquery MovementUsers($spaceId: ID!) {\n\t\tmovementUsers(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tname\n\t\t}\n\t}\n": typeof types.MovementUsersDocument,
};
const documents: Documents = {
    "\n\tfragment CopyProduct on Product {\n\t\tid\n\t\tname\n\t\tcategory\n\t\ttags\n\t\tbaseUnit\n\t\tmanufacturer\n\t\tmanufacturerNumber\n\t\tshelfLifeDays\n\t\topenedLifeDays\n\t\tcodes\n\t\tunits {\n\t\t\tid\n\t\t\tname\n\t\t\tfactor\n\t\t\tcodes\n\t\t}\n\t\timageUrl\n\t\twcpdProductId\n\t\tlabelCode\n\t\trevision\n\t}\n": types.CopyProductFragmentDoc,
    "\n\tfragment CopyLocation on Location {\n\t\tid\n\t\tname\n\t\ttype\n\t\tmovable\n\t\timageUrl\n\t\tlabelCode\n\t\trevision\n\t\tparent {\n\t\t\tid\n\t\t}\n\t}\n": types.CopyLocationFragmentDoc,
    "\n\tquery AppChanges($spaceId: ID!, $since: String) {\n\t\tchanges(spaceId: $spaceId, since: $since, movements: false) {\n\t\t\tcursor\n\t\t\thasMore\n\t\t\treload\n\t\t\tproducts {\n\t\t\t\t...CopyProduct\n\t\t\t}\n\t\t\tlocations {\n\t\t\t\t...CopyLocation\n\t\t\t}\n\t\t\tstockItems {\n\t\t\t\tid\n\t\t\t\texpiresOn\n\t\t\t\topenedOn\n\t\t\t\tquantity\n\t\t\t\tneedsReview\n\t\t\t\tupdatedAt\n\t\t\t\tproduct {\n\t\t\t\t\tid\n\t\t\t\t}\n\t\t\t\tlocation {\n\t\t\t\t\tid\n\t\t\t\t}\n\t\t\t}\n\t\t\tsettings {\n\t\t\t\tproductId\n\t\t\t\tminQuantity\n\t\t\t\treorderQuantity\n\t\t\t\treorderUnitId\n\t\t\t\tdefaultLocationId\n\t\t\t\trevision\n\t\t\t}\n\t\t\tdeletedProductIds\n\t\t\tdeletedLocationIds\n\t\t}\n\t}\n": types.AppChangesDocument,
    "\n\tfragment CountedLine on CountLine {\n\t\tid\n\t\tproduct {\n\t\t\tid\n\t\t\tname\n\t\t\tbaseUnit\n\t\t}\n\t\tlocation {\n\t\t\tid\n\t\t\tname\n\t\t}\n\t\texpected\n\t\tcounted\n\t\trows {\n\t\t\texpiresOn\n\t\t\topenedOn\n\t\t\texpected\n\t\t\tcounted\n\t\t}\n\t\tentries {\n\t\t\tid\n\t\t\tquantity\n\t\t\tunitName\n\t\t\tunitQuantity\n\t\t\tcountedAt\n\t\t\tuser {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": types.CountedLineFragmentDoc,
    "\n\tquery AppCounts($spaceId: ID!) {\n\t\tcountSessions(spaceId: $spaceId, openOnly: true) {\n\t\t\tid\n\t\t\tname\n\t\t\tstatus\n\t\t\trevision\n\t\t\tlocationIds\n\t\t\tlines(countedOnly: true) {\n\t\t\t\t...CountedLine\n\t\t\t}\n\t\t}\n\t}\n": types.AppCountsDocument,
    "\n\tmutation AppCountLine($input: CountLineInput!) {\n\t\tcountLine(input: $input) {\n\t\t\t...CountedLine\n\t\t}\n\t}\n": types.AppCountLineDocument,
    "\n\tmutation AppSubmitCount($id: ID!, $revision: Int!) {\n\t\tsubmitCount(id: $id, revision: $revision) {\n\t\t\tid\n\t\t\tstatus\n\t\t\trevision\n\t\t}\n\t}\n": types.AppSubmitCountDocument,
    "\n\tquery AppFindProducts($spaceId: ID!, $search: String!) {\n\t\tproducts(spaceId: $spaceId, search: $search, take: 20) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\timageUrl\n\t\t}\n\t}\n": types.AppFindProductsDocument,
    "\n\tquery AppLabelTarget($kind: LabelKind!, $code: String!) {\n\t\tlabelTarget(kind: $kind, code: $code) {\n\t\t\tlocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tmovable\n\t\t\t\tpath {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t}\n\t\t\t}\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tspaces {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": types.AppLabelTargetDocument,
    "\n\tquery AppMe {\n\t\tme {\n\t\t\tid\n\t\t\tname\n\t\t\temail\n\t\t\tlocale\n\t\t\torganizations {\n\t\t\t\torganization {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n": types.AppMeDocument,
    "\n\tquery AppProduct($spaceId: ID!, $id: ID!) {\n\t\tproduct(spaceId: $spaceId, id: $id) {\n\t\t\t...CopyProduct\n\t\t}\n\t}\n": types.AppProductDocument,
    "\n\tmutation AppUpdateProduct(\n\t\t$spaceId: ID!\n\t\t$id: ID!\n\t\t$input: UpdateProductInput!\n\t) {\n\t\tupdateProduct(spaceId: $spaceId, id: $id, input: $input) {\n\t\t\t...CopyProduct\n\t\t}\n\t}\n": types.AppUpdateProductDocument,
    "\n\tfragment CopySetting on ProductSpaceSetting {\n\t\tproductId\n\t\tminQuantity\n\t\treorderQuantity\n\t\treorderUnitId\n\t\tdefaultLocationId\n\t\trevision\n\t}\n": types.CopySettingFragmentDoc,
    "\n\tmutation AppSetProductSetting(\n\t\t$spaceId: ID!\n\t\t$id: ID!\n\t\t$input: ProductSettingInput!\n\t) {\n\t\tsetProductSetting(spaceId: $spaceId, productId: $id, input: $input) {\n\t\t\t...CopySetting\n\t\t}\n\t}\n": types.AppSetProductSettingDocument,
    "\n\tquery AppProductSetting($spaceId: ID!, $id: ID!) {\n\t\tproductSetting(spaceId: $spaceId, productId: $id) {\n\t\t\t...CopySetting\n\t\t}\n\t}\n": types.AppProductSettingDocument,
    "\n\tquery AppKeptProduct($spaceId: ID!, $id: ID!) {\n\t\tproductChanges(spaceId: $spaceId, productId: $id) {\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": types.AppKeptProductDocument,
    "\n\tquery AppProductChanges($spaceId: ID!, $id: ID!) {\n\t\tproductChanges(spaceId: $spaceId, productId: $id) {\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tcategory\n\t\t\t\tshelfLifeDays\n\t\t\t\topenedLifeDays\n\t\t\t}\n\t\t\tfields {\n\t\t\t\tfield\n\t\t\t\tperson\n\t\t\t\tat\n\t\t\t}\n\t\t}\n\t\tproductSetting(spaceId: $spaceId, productId: $id) {\n\t\t\tminQuantity\n\t\t}\n\t}\n": types.AppProductChangesDocument,
    "\n\tquery AppLookupCode($spaceId: ID!, $code: String!) {\n\t\tlookupCode(spaceId: $spaceId, code: $code) {\n\t\t\texistsInCatalog\n\t\t\tproduct {\n\t\t\t\t...CopyProduct\n\t\t\t}\n\t\t\tunit {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t}\n\t\t\tsuggestion {\n\t\t\t\tname\n\t\t\t\tmanufacturer\n\t\t\t\tgtin\n\t\t\t\twcpdProductId\n\t\t\t}\n\t\t}\n\t}\n": types.AppLookupCodeDocument,
    "\n\tmutation AppCreateProduct($spaceId: ID!, $input: CreateProductInput!) {\n\t\tcreateProduct(spaceId: $spaceId, input: $input) {\n\t\t\t...CopyProduct\n\t\t}\n\t}\n": types.AppCreateProductDocument,
    "\n\tquery AppPushPreferences {\n\t\tmyPushPreferences {\n\t\t\tshopping\n\t\t\tminStock\n\t\t}\n\t}\n": types.AppPushPreferencesDocument,
    "\n\tmutation AppUpdatePush($input: UpdatePushPreferencesInput!) {\n\t\tupdatePushPreferences(input: $input) {\n\t\t\tshopping\n\t\t\tminStock\n\t\t}\n\t}\n": types.AppUpdatePushDocument,
    "\n\tmutation AppRegisterPush($token: String!) {\n\t\tregisterPushToken(token: $token)\n\t}\n": types.AppRegisterPushDocument,
    "\n\tmutation AppUnregisterPush {\n\t\tunregisterPushToken\n\t}\n": types.AppUnregisterPushDocument,
    "\n\tquery AppSpaces($organizationId: ID) {\n\t\tspaces(organizationId: $organizationId) {\n\t\t\tid\n\t\t\tname\n\t\t\tmode\n\t\t\tmodules\n\t\t\tmyRole\n\t\t\treadOnlyReason\n\t\t\towner {\n\t\t\t\tkind\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": types.AppSpacesDocument,
    "\n\tquery AppSpace($id: ID!) {\n\t\tspace(id: $id) {\n\t\t\tid\n\t\t\tname\n\t\t\ttimezone\n\t\t\tmode\n\t\t\tmodules\n\t\t\tmyRole\n\t\t\treadOnlyReason\n\t\t\towner {\n\t\t\t\tkind\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": types.AppSpaceDocument,
    "\n\tquery AppLocations($spaceId: ID!) {\n\t\tlocations(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tname\n\t\t\tparent {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t}\n": types.AppLocationsDocument,
    "\n\tquery AppStock(\n\t\t$spaceId: ID!\n\t\t$locationId: ID\n\t\t$search: String\n\t\t$expiringWithinDays: Int\n\t) {\n\t\tstock(\n\t\t\tspaceId: $spaceId\n\t\t\tlocationId: $locationId\n\t\t\tsearch: $search\n\t\t\texpiringWithinDays: $expiringWithinDays\n\t\t) {\n\t\t\t...StockRow\n\t\t}\n\t}\n": types.AppStockDocument,
    "\n\tquery AppLowStock($spaceId: ID!) {\n\t\tlowStock(spaceId: $spaceId) {\n\t\t\tonHand\n\t\t\tminQuantity\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t\timageUrl\n\t\t\t}\n\t\t}\n\t}\n": types.AppLowStockDocument,
    "\n\tfragment StockRow on StockItem {\n\t\tid\n\t\texpiresOn\n\t\topenedOn\n\t\tquantity\n\t\tneedsReview\n\t\tupdatedAt\n\t\tproduct {\n\t\t\tid\n\t\t\tname\n\t\t\tbaseUnit\n\t\t\timageUrl\n\t\t}\n\t\tlocation {\n\t\t\tid\n\t\t\tname\n\t\t}\n\t}\n": types.StockRowFragmentDoc,
    "\n\tmutation AppBook($input: BookingInput!) {\n\t\tbook(input: $input) {\n\t\t\tstockItems {\n\t\t\t\t...StockRow\n\t\t\t}\n\t\t}\n\t}\n": types.AppBookDocument,
    "\n\tquery AppShopping($spaceId: ID!) {\n\t\tshoppingList(spaceId: $spaceId, includeChecked: true) {\n\t\t\tid\n\t\t\tname\n\t\t\tquantity\n\t\t\tnote\n\t\t\tunit\n\t\t\tcheckedAt\n\t\t\trevision\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t\tshelfLifeDays\n\t\t\t\tunits {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tfactor\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n": types.AppShoppingDocument,
    "\n\tmutation AppAddShopping($input: AddShoppingItemInput!) {\n\t\taddShoppingItem(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": types.AppAddShoppingDocument,
    "\n\tmutation AppCheckShopping($input: CheckShoppingItemInput!) {\n\t\tcheckShoppingItem(input: $input) {\n\t\t\tid\n\t\t\tbookedStockItems {\n\t\t\t\t...StockRow\n\t\t\t}\n\t\t}\n\t}\n": types.AppCheckShoppingDocument,
    "\n\tquery AppOpenLines($spaceId: ID!) {\n\t\tshoppingList(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tsource\n\t\t\trevision\n\t\t}\n\t}\n": types.AppOpenLinesDocument,
    "\n\tmutation AppAlmostEmpty($spaceId: ID!, $productId: ID!) {\n\t\tmarkAlmostEmpty(spaceId: $spaceId, productId: $productId) {\n\t\t\tid\n\t\t\tsource\n\t\t\tcreatedById\n\t\t\trevision\n\t\t}\n\t}\n": types.AppAlmostEmptyDocument,
    "\n\tmutation AppRemoveShopping($id: ID!) {\n\t\tremoveShoppingItem(id: $id)\n\t}\n": types.AppRemoveShoppingDocument,
    "\n\tmutation AppCreateLocation($input: CreateLocationInput!) {\n\t\tcreateLocation(input: $input) {\n\t\t\t...CopyLocation\n\t\t}\n\t}\n": types.AppCreateLocationDocument,
    "\n\tmutation AppMoveLocation($input: MoveLocationInput!) {\n\t\tmoveLocation(input: $input) {\n\t\t\t...CopyLocation\n\t\t}\n\t}\n": types.AppMoveLocationDocument,
    "\n\tquery AppSettings {\n\t\tmySettings {\n\t\t\texpiryDays\n\t\t}\n\t}\n": types.AppSettingsDocument,
    "\n\tquery AuditLog($spaceId: ID!, $filter: AuditFilter, $cursor: String) {\n\t\tauditLog(spaceId: $spaceId, filter: $filter, cursor: $cursor) {\n\t\t\tcursor\n\t\t\tsince\n\t\t\tpeople {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tentries {\n\t\t\t\tid\n\t\t\t\tat\n\t\t\t\tpersonId\n\t\t\t\tperson\n\t\t\t\tchanged\n\t\t\t\twhat\n\t\t\t}\n\t\t}\n\t}\n": types.AuditLogDocument,
    "\n\tquery Catalog($spaceId: ID!, $search: String) {\n\t\tproducts(spaceId: $spaceId, search: $search) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\twcpdProductId\n\t\t\trevision\n\t\t}\n\t}\n": types.CatalogDocument,
    "\n\tquery CatalogProduct($spaceId: ID!, $id: ID!) {\n\t\tproduct(spaceId: $spaceId, id: $id) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\twcpdProductId\n\t\t\trevision\n\t\t}\n\t}\n": types.CatalogProductDocument,
    "\n\tquery LookupCode($spaceId: ID!, $code: String!) {\n\t\tlookupCode(spaceId: $spaceId, code: $code) {\n\t\t\texistsInCatalog\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t\tshelfLifeDays\n\t\t\t\timageUrl\n\t\t\t\tunits {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tfactor\n\t\t\t\t}\n\t\t\t}\n\t\t\tunit {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t}\n\t\t\tsuggestion {\n\t\t\t\tname\n\t\t\t\tmanufacturer\n\t\t\t\tgtin\n\t\t\t\twcpdProductId\n\t\t\t\timageUrl\n\t\t\t}\n\t\t}\n\t}\n": types.LookupCodeDocument,
    "\n\tquery ProductDatabase(\n\t\t$spaceId: ID!\n\t\t$search: String!\n\t\t$includeKnown: Boolean\n\t) {\n\t\tsearchProductDatabase(\n\t\t\tspaceId: $spaceId\n\t\t\tsearch: $search\n\t\t\tincludeKnown: $includeKnown\n\t\t) {\n\t\t\tname\n\t\t\tmanufacturer\n\t\t\tgtin\n\t\t\twcpdProductId\n\t\t\timageUrl\n\t\t}\n\t}\n": types.ProductDatabaseDocument,
    "\n\tquery ProductOpenedDays($spaceId: ID!, $id: ID!) {\n\t\tproduct(spaceId: $spaceId, id: $id) {\n\t\t\tid\n\t\t\topenedLifeDays\n\t\t\trevision\n\t\t}\n\t}\n": types.ProductOpenedDaysDocument,
    "\n\tmutation UpdateProduct(\n\t\t$spaceId: ID!\n\t\t$id: ID!\n\t\t$input: UpdateProductInput!\n\t) {\n\t\tupdateProduct(spaceId: $spaceId, id: $id, input: $input) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n": types.UpdateProductDocument,
    "\n\tmutation AddProductCode(\n\t\t$spaceId: ID!\n\t\t$id: ID!\n\t\t$code: String!\n\t\t$unitId: ID\n\t) {\n\t\taddProductCode(\n\t\t\tspaceId: $spaceId\n\t\t\tid: $id\n\t\t\tcode: $code\n\t\t\tunitId: $unitId\n\t\t) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n": types.AddProductCodeDocument,
    "\n\tmutation RemoveProductCode($spaceId: ID!, $id: ID!, $code: String!) {\n\t\tremoveProductCode(spaceId: $spaceId, id: $id, code: $code) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n": types.RemoveProductCodeDocument,
    "\n\tmutation AddProductUnit(\n\t\t$spaceId: ID!\n\t\t$productId: ID!\n\t\t$input: AddProductUnitInput!\n\t) {\n\t\taddProductUnit(\n\t\t\tspaceId: $spaceId\n\t\t\tproductId: $productId\n\t\t\tinput: $input\n\t\t) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n": types.AddProductUnitDocument,
    "\n\tmutation RemoveProductUnit($spaceId: ID!, $productId: ID!, $unitId: ID!) {\n\t\tremoveProductUnit(\n\t\t\tspaceId: $spaceId\n\t\t\tproductId: $productId\n\t\t\tunitId: $unitId\n\t\t) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n": types.RemoveProductUnitDocument,
    "\n\tquery ProductSetting($spaceId: ID!, $productId: ID!) {\n\t\tproductSetting(spaceId: $spaceId, productId: $productId) {\n\t\t\tproductId\n\t\t\tminQuantity\n\t\t\treorderQuantity\n\t\t\treorderUnitId\n\t\t\tdefaultLocationId\n\t\t\trevision\n\t\t}\n\t}\n": types.ProductSettingDocument,
    "\n\tmutation SetProductSetting(\n\t\t$spaceId: ID!\n\t\t$productId: ID!\n\t\t$input: ProductSettingInput!\n\t) {\n\t\tsetProductSetting(\n\t\t\tspaceId: $spaceId\n\t\t\tproductId: $productId\n\t\t\tinput: $input\n\t\t) {\n\t\t\tproductId\n\t\t\tminQuantity\n\t\t\treorderQuantity\n\t\t\treorderUnitId\n\t\t\tdefaultLocationId\n\t\t\trevision\n\t\t}\n\t}\n": types.SetProductSettingDocument,
    "\n\tmutation SetProductImage($spaceId: ID!, $id: ID!, $fileId: ID!) {\n\t\tsetProductImage(spaceId: $spaceId, id: $id, fileId: $fileId) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n": types.SetProductImageDocument,
    "\n\tmutation LinkProduct($spaceId: ID!, $id: ID!, $input: LinkProductInput!) {\n\t\tlinkProductToWcpd(spaceId: $spaceId, id: $id, input: $input) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\twcpdProductId\n\t\t\trevision\n\t\t}\n\t}\n": types.LinkProductDocument,
    "\n\tquery MergePreview($spaceId: ID!, $keepId: ID!, $dropId: ID!) {\n\t\tmergePreview(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) {\n\t\t\tkeep {\n\t\t\t\tproduct {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tbaseUnit\n\t\t\t\t}\n\t\t\t\tstock\n\t\t\t\tcodes\n\t\t\t\tmovements\n\t\t\t}\n\t\t\tdrop {\n\t\t\t\tproduct {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tbaseUnit\n\t\t\t\t}\n\t\t\t\tstock\n\t\t\t\tcodes\n\t\t\t\tmovements\n\t\t\t}\n\t\t\tresult {\n\t\t\t\tproduct {\n\t\t\t\t\tbaseUnit\n\t\t\t\t}\n\t\t\t\tstock\n\t\t\t\tcodes\n\t\t\t\tmovements\n\t\t\t}\n\t\t}\n\t}\n": types.MergePreviewDocument,
    "\n\tmutation MergeProducts($spaceId: ID!, $keepId: ID!, $dropId: ID!) {\n\t\tmergeProducts(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) {\n\t\t\tid\n\t\t}\n\t}\n": types.MergeProductsDocument,
    "\n\tmutation UpdateProducts(\n\t\t$spaceId: ID!\n\t\t$ids: [ID!]!\n\t\t$input: UpdateProductsInput!\n\t) {\n\t\tupdateProducts(spaceId: $spaceId, ids: $ids, input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": types.UpdateProductsDocument,
    "\n\tmutation DeleteProduct($spaceId: ID!, $id: ID!, $revision: Int!) {\n\t\tdeleteProduct(spaceId: $spaceId, id: $id, revision: $revision)\n\t}\n": types.DeleteProductDocument,
    "\n\tquery CountSessions($spaceId: ID!) {\n\t\tcountSessions(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tname\n\t\t\tstatus\n\t\t\tstartedAt\n\t\t\tcountedLines\n\t\t\ttotalLines\n\t\t\tcountedBy {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": types.CountSessionsDocument,
    "\n\tquery CountSession($id: ID!) {\n\t\tcountSession(id: $id) {\n\t\t\tid\n\t\t\tname\n\t\t\tstatus\n\t\t\trevision\n\t\t\tlocationIds\n\t\t\tstartedAt\n\t\t\tsubmittedAt\n\t\t\tclosedAt\n\t\t\tclosedBy {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tcountedBy {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tcountedLines\n\t\t\ttotalLines\n\t\t\tdifferences\n\t\t\tlines {\n\t\t\t\tid\n\t\t\t\tproduct {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tbaseUnit\n\t\t\t\t\tunits {\n\t\t\t\t\t\tid\n\t\t\t\t\t\tname\n\t\t\t\t\t\tfactor\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t\tlocation {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t}\n\t\t\t\texpected\n\t\t\t\tcounted\n\t\t\t\tdifference\n\t\t\t\tcorrection\n\t\t\t\tskipped\n\t\t\t\trows {\n\t\t\t\t\texpiresOn\n\t\t\t\t\topenedOn\n\t\t\t\t\texpected\n\t\t\t\t\tcounted\n\t\t\t\t}\n\t\t\t\tentries {\n\t\t\t\t\tid\n\t\t\t\t\tquantity\n\t\t\t\t\tunitName\n\t\t\t\t\tunitQuantity\n\t\t\t\t\tcountedAt\n\t\t\t\t\tuser {\n\t\t\t\t\t\tid\n\t\t\t\t\t\tname\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n": types.CountSessionDocument,
    "\n\tmutation StartCount($id: ID!, $spaceId: ID!, $locationIds: [ID!]!) {\n\t\tstartCount(id: $id, spaceId: $spaceId, locationIds: $locationIds) {\n\t\t\tid\n\t\t}\n\t}\n": types.StartCountDocument,
    "\n\tmutation CountLine($input: CountLineInput!) {\n\t\tcountLine(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": types.CountLineDocument,
    "\n\t\tmutation SubmitCount($id: ID!, $revision: Int!) {\n\t\t\tsubmitCount(id: $id, revision: $revision) {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t": types.SubmitCountDocument,
    "\n\t\tmutation ReopenCount($id: ID!, $revision: Int!) {\n\t\t\treopenCount(id: $id, revision: $revision) {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t": types.ReopenCountDocument,
    "\n\t\tmutation CloseCount($id: ID!, $revision: Int!) {\n\t\t\tcloseCount(id: $id, revision: $revision) {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t": types.CloseCountDocument,
    "\n\t\tmutation CancelCount($id: ID!, $revision: Int!) {\n\t\t\tcancelCount(id: $id, revision: $revision) {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t": types.CancelCountDocument,
    "\n\tquery ImportPreview(\n\t\t$spaceId: ID!\n\t\t$rows: [ImportRowInput!]!\n\t\t$createLocations: Boolean\n\t\t$locationId: ID\n\t\t$numberFormat: ImportNumberFormat\n\t) {\n\t\timportPreview(\n\t\t\tspaceId: $spaceId\n\t\t\trows: $rows\n\t\t\tcreateLocations: $createLocations\n\t\t\tlocationId: $locationId\n\t\t\tnumberFormat: $numberFormat\n\t\t) {\n\t\t\tproductsLeft\n\t\t\trows {\n\t\t\t\tline\n\t\t\t\taction\n\t\t\t\treason\n\t\t\t\tfield\n\t\t\t\tproductName\n\t\t\t\tbaseUnit\n\t\t\t\tlocationPath\n\t\t\t\tnewLocation\n\t\t\t\texpiresOn\n\t\t\t\topenedOn\n\t\t\t\tquantity\n\t\t\t\tstockNow\n\t\t\t\tstockKey\n\t\t\t\totherStock\n\t\t\t\tkept\n\t\t\t\tunchanged\n\t\t\t}\n\t\t}\n\t}\n": types.ImportPreviewDocument,
    "\n\tmutation ImportRows($input: ImportRowsInput!) {\n\t\timportRows(input: $input) {\n\t\t\tline\n\t\t\toutcome\n\t\t\treason\n\t\t\tfield\n\t\t\tbooked\n\t\t}\n\t}\n": types.ImportRowsDocument,
    "\n\tmutation Labels(\n\t\t$spaceId: ID!\n\t\t$kind: LabelKind!\n\t\t$ids: [ID!]!\n\t\t$first: Int\n\t) {\n\t\tlabels(spaceId: $spaceId, kind: $kind, ids: $ids, first: $first) {\n\t\t\tid\n\t\t\tname\n\t\t\tdetail\n\t\t\turl\n\t\t}\n\t}\n": types.LabelsDocument,
    "\n\tquery LabelProducts($spaceId: ID!, $search: String, $skip: Int) {\n\t\tproducts(spaceId: $spaceId, search: $search, take: 200, skip: $skip) {\n\t\t\tid\n\t\t\tname\n\t\t}\n\t}\n": types.LabelProductsDocument,
    "\n\tquery LabelTarget($kind: LabelKind!, $code: String!) {\n\t\tlabelTarget(kind: $kind, code: $code) {\n\t\t\tlocation {\n\t\t\t\tid\n\t\t\t}\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tspaces {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tmode\n\t\t\t}\n\t\t}\n\t}\n": types.LabelTargetDocument,
    "\n\tquery Me {\n\t\tme {\n\t\t\tid\n\t\t\tname\n\t\t\temail\n\t\t\timage\n\t\t\tisInstanceAdmin\n\t\t\ttwoFactorEnabled\n\t\t\tprivateAccess\n\t\t\tlocale\n\t\t\torganizations {\n\t\t\t\trole\n\t\t\t\torganization {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tslug\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n": types.MeDocument,
    "\n\tquery MySettings {\n\t\tmySettings {\n\t\t\texpiryDigest\n\t\t\texpiryDays\n\t\t}\n\t}\n": types.MySettingsDocument,
    "\n\tmutation UpdateMySettings($input: UpdateMySettingsInput!) {\n\t\tupdateMySettings(input: $input) {\n\t\t\texpiryDigest\n\t\t\texpiryDays\n\t\t}\n\t}\n": types.UpdateMySettingsDocument,
    "\n\tquery ShoppingList($spaceId: ID!, $includeChecked: Boolean) {\n\t\tshoppingList(spaceId: $spaceId, includeChecked: $includeChecked) {\n\t\t\tid\n\t\t\tname\n\t\t\tquantity\n\t\t\tnote\n\t\t\tunit\n\t\t\tsource\n\t\t\tonHand\n\t\t\tminQuantity\n\t\t\tcheckedAt\n\t\t\trevision\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t\tshelfLifeDays\n\t\t\t\tunits {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tfactor\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n": types.ShoppingListDocument,
    "\n\tmutation AddShoppingItem($input: AddShoppingItemInput!) {\n\t\taddShoppingItem(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": types.AddShoppingItemDocument,
    "\n\tmutation UpdateShoppingItem($id: ID!, $input: UpdateShoppingItemInput!) {\n\t\tupdateShoppingItem(id: $id, input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": types.UpdateShoppingItemDocument,
    "\n\tquery LowStock($spaceId: ID!) {\n\t\tlowStock(spaceId: $spaceId) {\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t}\n\t\t\tonHand\n\t\t\tminQuantity\n\t\t\tsuggestedQuantity\n\t\t\tsuggestedUnit {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t}\n\t\t\tlocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": types.LowStockDocument,
    "\n\tmutation CheckShoppingItem($input: CheckShoppingItemInput!) {\n\t\tcheckShoppingItem(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": types.CheckShoppingItemDocument,
    "\n\tmutation UncheckShoppingItem($id: ID!) {\n\t\tuncheckShoppingItem(id: $id) {\n\t\t\tid\n\t\t}\n\t}\n": types.UncheckShoppingItemDocument,
    "\n\tmutation RemoveShoppingItem($id: ID!) {\n\t\tremoveShoppingItem(id: $id)\n\t}\n": types.RemoveShoppingItemDocument,
    "\n\tmutation ClearCheckedShoppingItems($spaceId: ID!) {\n\t\tclearCheckedShoppingItems(spaceId: $spaceId)\n\t}\n": types.ClearCheckedShoppingItemsDocument,
    "\n\tquery Spaces($organizationId: ID) {\n\t\tspaces(organizationId: $organizationId) {\n\t\t\tid\n\t\t\tname\n\t\t\tmode\n\t\t\tmodules\n\t\t\ttimezone\n\t\t\towner {\n\t\t\t\tkind\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tmyRole\n\t\t\treadOnlyReason\n\t\t}\n\t}\n": types.SpacesDocument,
    "\n\tquery Space($id: ID!) {\n\t\tspace(id: $id) {\n\t\t\tid\n\t\t\tname\n\t\t\tmode\n\t\t\tmodules\n\t\t\tlockedModules\n\t\t\tpausedModules\n\t\t\ttimezone\n\t\t\towner {\n\t\t\t\tkind\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tmyRole\n\t\t\treadOnlyReason\n\t\t}\n\t}\n": types.SpaceDocument,
    "\n\tmutation CreateSpace($input: CreateSpaceInput!) {\n\t\tcreateSpace(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": types.CreateSpaceDocument,
    "\n\tmutation UpdateSpace($id: ID!, $input: UpdateSpaceInput!) {\n\t\tupdateSpace(id: $id, input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": types.UpdateSpaceDocument,
    "\n\tmutation DeleteSpace($id: ID!) {\n\t\tdeleteSpace(id: $id)\n\t}\n": types.DeleteSpaceDocument,
    "\n\tquery SpaceGrants($spaceId: ID!) {\n\t\tspaceGrants(spaceId: $spaceId) {\n\t\t\tid\n\t\t\trole\n\t\t\tuser {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\temail\n\t\t\t}\n\t\t\tteam {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": types.SpaceGrantsDocument,
    "\n\tquery SpaceInvites($spaceId: ID!) {\n\t\tspaceInvites(spaceId: $spaceId) {\n\t\t\tid\n\t\t\temail\n\t\t\trole\n\t\t\texpiresAt\n\t\t\tlink\n\t\t}\n\t}\n": types.SpaceInvitesDocument,
    "\n\tmutation ShareSpace($spaceId: ID!, $input: ShareSpaceInput!) {\n\t\tshareSpace(spaceId: $spaceId, input: $input) {\n\t\t\tgrant {\n\t\t\t\tid\n\t\t\t}\n\t\t\tinvite {\n\t\t\t\tid\n\t\t\t\tlink\n\t\t\t}\n\t\t}\n\t}\n": types.ShareSpaceDocument,
    "\n\tmutation UpdateSpaceGrant($id: ID!, $role: SpaceRole!) {\n\t\tupdateSpaceGrant(id: $id, role: $role) {\n\t\t\tid\n\t\t}\n\t}\n": types.UpdateSpaceGrantDocument,
    "\n\tmutation RevokeSpaceGrant($id: ID!) {\n\t\trevokeSpaceGrant(id: $id)\n\t}\n": types.RevokeSpaceGrantDocument,
    "\n\tmutation RevokeSpaceInvite($id: ID!) {\n\t\trevokeSpaceInvite(id: $id)\n\t}\n": types.RevokeSpaceInviteDocument,
    "\n\tquery Locations($spaceId: ID!) {\n\t\tlocations(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tname\n\t\t\ttype\n\t\t\tmovable\n\t\t\timageUrl\n\t\t\trevision\n\t\t\tparent {\n\t\t\t\tid\n\t\t\t}\n\t\t\tpath {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": types.LocationsDocument,
    "\n\tmutation CreateLocation($input: CreateLocationInput!) {\n\t\tcreateLocation(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n": types.CreateLocationDocument,
    "\n\tmutation UpdateLocation($id: ID!, $input: UpdateLocationInput!) {\n\t\tupdateLocation(id: $id, input: $input) {\n\t\t\tid\n\t\t\trevision\n\t\t}\n\t}\n": types.UpdateLocationDocument,
    "\n\tmutation DeleteLocation($id: ID!, $revision: Int!) {\n\t\tdeleteLocation(id: $id, revision: $revision)\n\t}\n": types.DeleteLocationDocument,
    "\n\tmutation MoveLocation($input: MoveLocationInput!) {\n\t\tmoveLocation(input: $input) {\n\t\t\tid\n\t\t\trevision\n\t\t}\n\t}\n": types.MoveLocationDocument,
    "\n\tmutation SetLocationImage($id: ID!, $fileId: ID) {\n\t\tsetLocationImage(id: $id, fileId: $fileId) {\n\t\t\tid\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n": types.SetLocationImageDocument,
    "\n\tquery Stock(\n\t\t$spaceId: ID!\n\t\t$locationId: ID\n\t\t$search: String\n\t\t$expiringWithinDays: Int\n\t\t$sort: StockSort\n\t) {\n\t\tstock(\n\t\t\tspaceId: $spaceId\n\t\t\tlocationId: $locationId\n\t\t\tsearch: $search\n\t\t\texpiringWithinDays: $expiringWithinDays\n\t\t\tsort: $sort\n\t\t) {\n\t\t\tid\n\t\t\texpiresOn\n\t\t\topenedOn\n\t\t\tquantity\n\t\t\tneedsReview\n\t\t\tupdatedAt\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tcategory\n\t\t\t\tbaseUnit\n\t\t\t\tshelfLifeDays\n\t\t\t\topenedLifeDays\n\t\t\t\tunits {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tfactor\n\t\t\t\t}\n\t\t\t}\n\t\t\tlocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": types.StockDocument,
    "\n\tquery Products($spaceId: ID!, $search: String) {\n\t\tproducts(spaceId: $spaceId, search: $search) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tshelfLifeDays\n\t\t\timageUrl\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t}\n\t\t}\n\t}\n": types.ProductsDocument,
    "\n\tquery StockTotals($spaceId: ID!, $search: String) {\n\t\tstockTotals(spaceId: $spaceId, search: $search) {\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t}\n\t\t\tquantity\n\t\t}\n\t}\n": types.StockTotalsDocument,
    "\n\tquery ProductByCode($spaceId: ID!, $code: String!) {\n\t\tproductByCode(spaceId: $spaceId, code: $code) {\n\t\t\tid\n\t\t\tname\n\t\t\tbaseUnit\n\t\t\tshelfLifeDays\n\t\t}\n\t}\n": types.ProductByCodeDocument,
    "\n\tmutation Book($input: BookingInput!) {\n\t\tbook(input: $input) {\n\t\t\tmovement {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t}\n": types.BookDocument,
    "\n\tmutation MoveStock($input: MoveStockInput!) {\n\t\tmoveStock(input: $input) {\n\t\t\tmovements {\n\t\t\t\tid\n\t\t\t}\n\t\t\tskippedStockItemIds\n\t\t}\n\t}\n": types.MoveStockDocument,
    "\n\tquery Movements(\n\t\t$spaceId: ID!\n\t\t$productId: ID\n\t\t$locationId: ID\n\t\t$userId: ID\n\t) {\n\t\tmovements(\n\t\t\tspaceId: $spaceId\n\t\t\tproductId: $productId\n\t\t\tlocationId: $locationId\n\t\t\tuserId: $userId\n\t\t) {\n\t\t\tid\n\t\t\ttype\n\t\t\tquantity\n\t\t\tunitName\n\t\t\tunitQuantity\n\t\t\texpiresOn\n\t\t\tnote\n\t\t\tuserId\n\t\t\tuser {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\toccurredAt\n\t\t\tcountSessionId\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t}\n\t\t\tfromLocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\ttoLocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tmovedLocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n": types.MovementsDocument,
    "\n\tquery MovementUsers($spaceId: ID!) {\n\t\tmovementUsers(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tname\n\t\t}\n\t}\n": types.MovementUsersDocument,
};

/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 *
 *
 * @example
 * ```ts
 * const query = graphql(`query GetUser($id: ID!) { user(id: $id) { name } }`);
 * ```
 *
 * The query argument is unknown!
 * Please regenerate the types.
 */
export function graphql(source: string): unknown;

/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tfragment CopyProduct on Product {\n\t\tid\n\t\tname\n\t\tcategory\n\t\ttags\n\t\tbaseUnit\n\t\tmanufacturer\n\t\tmanufacturerNumber\n\t\tshelfLifeDays\n\t\topenedLifeDays\n\t\tcodes\n\t\tunits {\n\t\t\tid\n\t\t\tname\n\t\t\tfactor\n\t\t\tcodes\n\t\t}\n\t\timageUrl\n\t\twcpdProductId\n\t\tlabelCode\n\t\trevision\n\t}\n"): (typeof documents)["\n\tfragment CopyProduct on Product {\n\t\tid\n\t\tname\n\t\tcategory\n\t\ttags\n\t\tbaseUnit\n\t\tmanufacturer\n\t\tmanufacturerNumber\n\t\tshelfLifeDays\n\t\topenedLifeDays\n\t\tcodes\n\t\tunits {\n\t\t\tid\n\t\t\tname\n\t\t\tfactor\n\t\t\tcodes\n\t\t}\n\t\timageUrl\n\t\twcpdProductId\n\t\tlabelCode\n\t\trevision\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tfragment CopyLocation on Location {\n\t\tid\n\t\tname\n\t\ttype\n\t\tmovable\n\t\timageUrl\n\t\tlabelCode\n\t\trevision\n\t\tparent {\n\t\t\tid\n\t\t}\n\t}\n"): (typeof documents)["\n\tfragment CopyLocation on Location {\n\t\tid\n\t\tname\n\t\ttype\n\t\tmovable\n\t\timageUrl\n\t\tlabelCode\n\t\trevision\n\t\tparent {\n\t\t\tid\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppChanges($spaceId: ID!, $since: String) {\n\t\tchanges(spaceId: $spaceId, since: $since, movements: false) {\n\t\t\tcursor\n\t\t\thasMore\n\t\t\treload\n\t\t\tproducts {\n\t\t\t\t...CopyProduct\n\t\t\t}\n\t\t\tlocations {\n\t\t\t\t...CopyLocation\n\t\t\t}\n\t\t\tstockItems {\n\t\t\t\tid\n\t\t\t\texpiresOn\n\t\t\t\topenedOn\n\t\t\t\tquantity\n\t\t\t\tneedsReview\n\t\t\t\tupdatedAt\n\t\t\t\tproduct {\n\t\t\t\t\tid\n\t\t\t\t}\n\t\t\t\tlocation {\n\t\t\t\t\tid\n\t\t\t\t}\n\t\t\t}\n\t\t\tsettings {\n\t\t\t\tproductId\n\t\t\t\tminQuantity\n\t\t\t\treorderQuantity\n\t\t\t\treorderUnitId\n\t\t\t\tdefaultLocationId\n\t\t\t\trevision\n\t\t\t}\n\t\t\tdeletedProductIds\n\t\t\tdeletedLocationIds\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppChanges($spaceId: ID!, $since: String) {\n\t\tchanges(spaceId: $spaceId, since: $since, movements: false) {\n\t\t\tcursor\n\t\t\thasMore\n\t\t\treload\n\t\t\tproducts {\n\t\t\t\t...CopyProduct\n\t\t\t}\n\t\t\tlocations {\n\t\t\t\t...CopyLocation\n\t\t\t}\n\t\t\tstockItems {\n\t\t\t\tid\n\t\t\t\texpiresOn\n\t\t\t\topenedOn\n\t\t\t\tquantity\n\t\t\t\tneedsReview\n\t\t\t\tupdatedAt\n\t\t\t\tproduct {\n\t\t\t\t\tid\n\t\t\t\t}\n\t\t\t\tlocation {\n\t\t\t\t\tid\n\t\t\t\t}\n\t\t\t}\n\t\t\tsettings {\n\t\t\t\tproductId\n\t\t\t\tminQuantity\n\t\t\t\treorderQuantity\n\t\t\t\treorderUnitId\n\t\t\t\tdefaultLocationId\n\t\t\t\trevision\n\t\t\t}\n\t\t\tdeletedProductIds\n\t\t\tdeletedLocationIds\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tfragment CountedLine on CountLine {\n\t\tid\n\t\tproduct {\n\t\t\tid\n\t\t\tname\n\t\t\tbaseUnit\n\t\t}\n\t\tlocation {\n\t\t\tid\n\t\t\tname\n\t\t}\n\t\texpected\n\t\tcounted\n\t\trows {\n\t\t\texpiresOn\n\t\t\topenedOn\n\t\t\texpected\n\t\t\tcounted\n\t\t}\n\t\tentries {\n\t\t\tid\n\t\t\tquantity\n\t\t\tunitName\n\t\t\tunitQuantity\n\t\t\tcountedAt\n\t\t\tuser {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tfragment CountedLine on CountLine {\n\t\tid\n\t\tproduct {\n\t\t\tid\n\t\t\tname\n\t\t\tbaseUnit\n\t\t}\n\t\tlocation {\n\t\t\tid\n\t\t\tname\n\t\t}\n\t\texpected\n\t\tcounted\n\t\trows {\n\t\t\texpiresOn\n\t\t\topenedOn\n\t\t\texpected\n\t\t\tcounted\n\t\t}\n\t\tentries {\n\t\t\tid\n\t\t\tquantity\n\t\t\tunitName\n\t\t\tunitQuantity\n\t\t\tcountedAt\n\t\t\tuser {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppCounts($spaceId: ID!) {\n\t\tcountSessions(spaceId: $spaceId, openOnly: true) {\n\t\t\tid\n\t\t\tname\n\t\t\tstatus\n\t\t\trevision\n\t\t\tlocationIds\n\t\t\tlines(countedOnly: true) {\n\t\t\t\t...CountedLine\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppCounts($spaceId: ID!) {\n\t\tcountSessions(spaceId: $spaceId, openOnly: true) {\n\t\t\tid\n\t\t\tname\n\t\t\tstatus\n\t\t\trevision\n\t\t\tlocationIds\n\t\t\tlines(countedOnly: true) {\n\t\t\t\t...CountedLine\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AppCountLine($input: CountLineInput!) {\n\t\tcountLine(input: $input) {\n\t\t\t...CountedLine\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation AppCountLine($input: CountLineInput!) {\n\t\tcountLine(input: $input) {\n\t\t\t...CountedLine\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AppSubmitCount($id: ID!, $revision: Int!) {\n\t\tsubmitCount(id: $id, revision: $revision) {\n\t\t\tid\n\t\t\tstatus\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation AppSubmitCount($id: ID!, $revision: Int!) {\n\t\tsubmitCount(id: $id, revision: $revision) {\n\t\t\tid\n\t\t\tstatus\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppFindProducts($spaceId: ID!, $search: String!) {\n\t\tproducts(spaceId: $spaceId, search: $search, take: 20) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\timageUrl\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppFindProducts($spaceId: ID!, $search: String!) {\n\t\tproducts(spaceId: $spaceId, search: $search, take: 20) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\timageUrl\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppLabelTarget($kind: LabelKind!, $code: String!) {\n\t\tlabelTarget(kind: $kind, code: $code) {\n\t\t\tlocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tmovable\n\t\t\t\tpath {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t}\n\t\t\t}\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tspaces {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppLabelTarget($kind: LabelKind!, $code: String!) {\n\t\tlabelTarget(kind: $kind, code: $code) {\n\t\t\tlocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tmovable\n\t\t\t\tpath {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t}\n\t\t\t}\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tspaces {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppMe {\n\t\tme {\n\t\t\tid\n\t\t\tname\n\t\t\temail\n\t\t\tlocale\n\t\t\torganizations {\n\t\t\t\torganization {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppMe {\n\t\tme {\n\t\t\tid\n\t\t\tname\n\t\t\temail\n\t\t\tlocale\n\t\t\torganizations {\n\t\t\t\torganization {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppProduct($spaceId: ID!, $id: ID!) {\n\t\tproduct(spaceId: $spaceId, id: $id) {\n\t\t\t...CopyProduct\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppProduct($spaceId: ID!, $id: ID!) {\n\t\tproduct(spaceId: $spaceId, id: $id) {\n\t\t\t...CopyProduct\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AppUpdateProduct(\n\t\t$spaceId: ID!\n\t\t$id: ID!\n\t\t$input: UpdateProductInput!\n\t) {\n\t\tupdateProduct(spaceId: $spaceId, id: $id, input: $input) {\n\t\t\t...CopyProduct\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation AppUpdateProduct(\n\t\t$spaceId: ID!\n\t\t$id: ID!\n\t\t$input: UpdateProductInput!\n\t) {\n\t\tupdateProduct(spaceId: $spaceId, id: $id, input: $input) {\n\t\t\t...CopyProduct\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tfragment CopySetting on ProductSpaceSetting {\n\t\tproductId\n\t\tminQuantity\n\t\treorderQuantity\n\t\treorderUnitId\n\t\tdefaultLocationId\n\t\trevision\n\t}\n"): (typeof documents)["\n\tfragment CopySetting on ProductSpaceSetting {\n\t\tproductId\n\t\tminQuantity\n\t\treorderQuantity\n\t\treorderUnitId\n\t\tdefaultLocationId\n\t\trevision\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AppSetProductSetting(\n\t\t$spaceId: ID!\n\t\t$id: ID!\n\t\t$input: ProductSettingInput!\n\t) {\n\t\tsetProductSetting(spaceId: $spaceId, productId: $id, input: $input) {\n\t\t\t...CopySetting\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation AppSetProductSetting(\n\t\t$spaceId: ID!\n\t\t$id: ID!\n\t\t$input: ProductSettingInput!\n\t) {\n\t\tsetProductSetting(spaceId: $spaceId, productId: $id, input: $input) {\n\t\t\t...CopySetting\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppProductSetting($spaceId: ID!, $id: ID!) {\n\t\tproductSetting(spaceId: $spaceId, productId: $id) {\n\t\t\t...CopySetting\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppProductSetting($spaceId: ID!, $id: ID!) {\n\t\tproductSetting(spaceId: $spaceId, productId: $id) {\n\t\t\t...CopySetting\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppKeptProduct($spaceId: ID!, $id: ID!) {\n\t\tproductChanges(spaceId: $spaceId, productId: $id) {\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppKeptProduct($spaceId: ID!, $id: ID!) {\n\t\tproductChanges(spaceId: $spaceId, productId: $id) {\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppProductChanges($spaceId: ID!, $id: ID!) {\n\t\tproductChanges(spaceId: $spaceId, productId: $id) {\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tcategory\n\t\t\t\tshelfLifeDays\n\t\t\t\topenedLifeDays\n\t\t\t}\n\t\t\tfields {\n\t\t\t\tfield\n\t\t\t\tperson\n\t\t\t\tat\n\t\t\t}\n\t\t}\n\t\tproductSetting(spaceId: $spaceId, productId: $id) {\n\t\t\tminQuantity\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppProductChanges($spaceId: ID!, $id: ID!) {\n\t\tproductChanges(spaceId: $spaceId, productId: $id) {\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tcategory\n\t\t\t\tshelfLifeDays\n\t\t\t\topenedLifeDays\n\t\t\t}\n\t\t\tfields {\n\t\t\t\tfield\n\t\t\t\tperson\n\t\t\t\tat\n\t\t\t}\n\t\t}\n\t\tproductSetting(spaceId: $spaceId, productId: $id) {\n\t\t\tminQuantity\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppLookupCode($spaceId: ID!, $code: String!) {\n\t\tlookupCode(spaceId: $spaceId, code: $code) {\n\t\t\texistsInCatalog\n\t\t\tproduct {\n\t\t\t\t...CopyProduct\n\t\t\t}\n\t\t\tunit {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t}\n\t\t\tsuggestion {\n\t\t\t\tname\n\t\t\t\tmanufacturer\n\t\t\t\tgtin\n\t\t\t\twcpdProductId\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppLookupCode($spaceId: ID!, $code: String!) {\n\t\tlookupCode(spaceId: $spaceId, code: $code) {\n\t\t\texistsInCatalog\n\t\t\tproduct {\n\t\t\t\t...CopyProduct\n\t\t\t}\n\t\t\tunit {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t}\n\t\t\tsuggestion {\n\t\t\t\tname\n\t\t\t\tmanufacturer\n\t\t\t\tgtin\n\t\t\t\twcpdProductId\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AppCreateProduct($spaceId: ID!, $input: CreateProductInput!) {\n\t\tcreateProduct(spaceId: $spaceId, input: $input) {\n\t\t\t...CopyProduct\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation AppCreateProduct($spaceId: ID!, $input: CreateProductInput!) {\n\t\tcreateProduct(spaceId: $spaceId, input: $input) {\n\t\t\t...CopyProduct\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppPushPreferences {\n\t\tmyPushPreferences {\n\t\t\tshopping\n\t\t\tminStock\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppPushPreferences {\n\t\tmyPushPreferences {\n\t\t\tshopping\n\t\t\tminStock\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AppUpdatePush($input: UpdatePushPreferencesInput!) {\n\t\tupdatePushPreferences(input: $input) {\n\t\t\tshopping\n\t\t\tminStock\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation AppUpdatePush($input: UpdatePushPreferencesInput!) {\n\t\tupdatePushPreferences(input: $input) {\n\t\t\tshopping\n\t\t\tminStock\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AppRegisterPush($token: String!) {\n\t\tregisterPushToken(token: $token)\n\t}\n"): (typeof documents)["\n\tmutation AppRegisterPush($token: String!) {\n\t\tregisterPushToken(token: $token)\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AppUnregisterPush {\n\t\tunregisterPushToken\n\t}\n"): (typeof documents)["\n\tmutation AppUnregisterPush {\n\t\tunregisterPushToken\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppSpaces($organizationId: ID) {\n\t\tspaces(organizationId: $organizationId) {\n\t\t\tid\n\t\t\tname\n\t\t\tmode\n\t\t\tmodules\n\t\t\tmyRole\n\t\t\treadOnlyReason\n\t\t\towner {\n\t\t\t\tkind\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppSpaces($organizationId: ID) {\n\t\tspaces(organizationId: $organizationId) {\n\t\t\tid\n\t\t\tname\n\t\t\tmode\n\t\t\tmodules\n\t\t\tmyRole\n\t\t\treadOnlyReason\n\t\t\towner {\n\t\t\t\tkind\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppSpace($id: ID!) {\n\t\tspace(id: $id) {\n\t\t\tid\n\t\t\tname\n\t\t\ttimezone\n\t\t\tmode\n\t\t\tmodules\n\t\t\tmyRole\n\t\t\treadOnlyReason\n\t\t\towner {\n\t\t\t\tkind\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppSpace($id: ID!) {\n\t\tspace(id: $id) {\n\t\t\tid\n\t\t\tname\n\t\t\ttimezone\n\t\t\tmode\n\t\t\tmodules\n\t\t\tmyRole\n\t\t\treadOnlyReason\n\t\t\towner {\n\t\t\t\tkind\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppLocations($spaceId: ID!) {\n\t\tlocations(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tname\n\t\t\tparent {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppLocations($spaceId: ID!) {\n\t\tlocations(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tname\n\t\t\tparent {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppStock(\n\t\t$spaceId: ID!\n\t\t$locationId: ID\n\t\t$search: String\n\t\t$expiringWithinDays: Int\n\t) {\n\t\tstock(\n\t\t\tspaceId: $spaceId\n\t\t\tlocationId: $locationId\n\t\t\tsearch: $search\n\t\t\texpiringWithinDays: $expiringWithinDays\n\t\t) {\n\t\t\t...StockRow\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppStock(\n\t\t$spaceId: ID!\n\t\t$locationId: ID\n\t\t$search: String\n\t\t$expiringWithinDays: Int\n\t) {\n\t\tstock(\n\t\t\tspaceId: $spaceId\n\t\t\tlocationId: $locationId\n\t\t\tsearch: $search\n\t\t\texpiringWithinDays: $expiringWithinDays\n\t\t) {\n\t\t\t...StockRow\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppLowStock($spaceId: ID!) {\n\t\tlowStock(spaceId: $spaceId) {\n\t\t\tonHand\n\t\t\tminQuantity\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t\timageUrl\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppLowStock($spaceId: ID!) {\n\t\tlowStock(spaceId: $spaceId) {\n\t\t\tonHand\n\t\t\tminQuantity\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t\timageUrl\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tfragment StockRow on StockItem {\n\t\tid\n\t\texpiresOn\n\t\topenedOn\n\t\tquantity\n\t\tneedsReview\n\t\tupdatedAt\n\t\tproduct {\n\t\t\tid\n\t\t\tname\n\t\t\tbaseUnit\n\t\t\timageUrl\n\t\t}\n\t\tlocation {\n\t\t\tid\n\t\t\tname\n\t\t}\n\t}\n"): (typeof documents)["\n\tfragment StockRow on StockItem {\n\t\tid\n\t\texpiresOn\n\t\topenedOn\n\t\tquantity\n\t\tneedsReview\n\t\tupdatedAt\n\t\tproduct {\n\t\t\tid\n\t\t\tname\n\t\t\tbaseUnit\n\t\t\timageUrl\n\t\t}\n\t\tlocation {\n\t\t\tid\n\t\t\tname\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AppBook($input: BookingInput!) {\n\t\tbook(input: $input) {\n\t\t\tstockItems {\n\t\t\t\t...StockRow\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation AppBook($input: BookingInput!) {\n\t\tbook(input: $input) {\n\t\t\tstockItems {\n\t\t\t\t...StockRow\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppShopping($spaceId: ID!) {\n\t\tshoppingList(spaceId: $spaceId, includeChecked: true) {\n\t\t\tid\n\t\t\tname\n\t\t\tquantity\n\t\t\tnote\n\t\t\tunit\n\t\t\tcheckedAt\n\t\t\trevision\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t\tshelfLifeDays\n\t\t\t\tunits {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tfactor\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppShopping($spaceId: ID!) {\n\t\tshoppingList(spaceId: $spaceId, includeChecked: true) {\n\t\t\tid\n\t\t\tname\n\t\t\tquantity\n\t\t\tnote\n\t\t\tunit\n\t\t\tcheckedAt\n\t\t\trevision\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t\tshelfLifeDays\n\t\t\t\tunits {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tfactor\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AppAddShopping($input: AddShoppingItemInput!) {\n\t\taddShoppingItem(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation AppAddShopping($input: AddShoppingItemInput!) {\n\t\taddShoppingItem(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AppCheckShopping($input: CheckShoppingItemInput!) {\n\t\tcheckShoppingItem(input: $input) {\n\t\t\tid\n\t\t\tbookedStockItems {\n\t\t\t\t...StockRow\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation AppCheckShopping($input: CheckShoppingItemInput!) {\n\t\tcheckShoppingItem(input: $input) {\n\t\t\tid\n\t\t\tbookedStockItems {\n\t\t\t\t...StockRow\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppOpenLines($spaceId: ID!) {\n\t\tshoppingList(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tsource\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppOpenLines($spaceId: ID!) {\n\t\tshoppingList(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tsource\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AppAlmostEmpty($spaceId: ID!, $productId: ID!) {\n\t\tmarkAlmostEmpty(spaceId: $spaceId, productId: $productId) {\n\t\t\tid\n\t\t\tsource\n\t\t\tcreatedById\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation AppAlmostEmpty($spaceId: ID!, $productId: ID!) {\n\t\tmarkAlmostEmpty(spaceId: $spaceId, productId: $productId) {\n\t\t\tid\n\t\t\tsource\n\t\t\tcreatedById\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AppRemoveShopping($id: ID!) {\n\t\tremoveShoppingItem(id: $id)\n\t}\n"): (typeof documents)["\n\tmutation AppRemoveShopping($id: ID!) {\n\t\tremoveShoppingItem(id: $id)\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AppCreateLocation($input: CreateLocationInput!) {\n\t\tcreateLocation(input: $input) {\n\t\t\t...CopyLocation\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation AppCreateLocation($input: CreateLocationInput!) {\n\t\tcreateLocation(input: $input) {\n\t\t\t...CopyLocation\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AppMoveLocation($input: MoveLocationInput!) {\n\t\tmoveLocation(input: $input) {\n\t\t\t...CopyLocation\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation AppMoveLocation($input: MoveLocationInput!) {\n\t\tmoveLocation(input: $input) {\n\t\t\t...CopyLocation\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AppSettings {\n\t\tmySettings {\n\t\t\texpiryDays\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AppSettings {\n\t\tmySettings {\n\t\t\texpiryDays\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery AuditLog($spaceId: ID!, $filter: AuditFilter, $cursor: String) {\n\t\tauditLog(spaceId: $spaceId, filter: $filter, cursor: $cursor) {\n\t\t\tcursor\n\t\t\tsince\n\t\t\tpeople {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tentries {\n\t\t\t\tid\n\t\t\t\tat\n\t\t\t\tpersonId\n\t\t\t\tperson\n\t\t\t\tchanged\n\t\t\t\twhat\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery AuditLog($spaceId: ID!, $filter: AuditFilter, $cursor: String) {\n\t\tauditLog(spaceId: $spaceId, filter: $filter, cursor: $cursor) {\n\t\t\tcursor\n\t\t\tsince\n\t\t\tpeople {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tentries {\n\t\t\t\tid\n\t\t\t\tat\n\t\t\t\tpersonId\n\t\t\t\tperson\n\t\t\t\tchanged\n\t\t\t\twhat\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery Catalog($spaceId: ID!, $search: String) {\n\t\tproducts(spaceId: $spaceId, search: $search) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\twcpdProductId\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery Catalog($spaceId: ID!, $search: String) {\n\t\tproducts(spaceId: $spaceId, search: $search) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\twcpdProductId\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery CatalogProduct($spaceId: ID!, $id: ID!) {\n\t\tproduct(spaceId: $spaceId, id: $id) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\twcpdProductId\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery CatalogProduct($spaceId: ID!, $id: ID!) {\n\t\tproduct(spaceId: $spaceId, id: $id) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\twcpdProductId\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery LookupCode($spaceId: ID!, $code: String!) {\n\t\tlookupCode(spaceId: $spaceId, code: $code) {\n\t\t\texistsInCatalog\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t\tshelfLifeDays\n\t\t\t\timageUrl\n\t\t\t\tunits {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tfactor\n\t\t\t\t}\n\t\t\t}\n\t\t\tunit {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t}\n\t\t\tsuggestion {\n\t\t\t\tname\n\t\t\t\tmanufacturer\n\t\t\t\tgtin\n\t\t\t\twcpdProductId\n\t\t\t\timageUrl\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery LookupCode($spaceId: ID!, $code: String!) {\n\t\tlookupCode(spaceId: $spaceId, code: $code) {\n\t\t\texistsInCatalog\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t\tshelfLifeDays\n\t\t\t\timageUrl\n\t\t\t\tunits {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tfactor\n\t\t\t\t}\n\t\t\t}\n\t\t\tunit {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t}\n\t\t\tsuggestion {\n\t\t\t\tname\n\t\t\t\tmanufacturer\n\t\t\t\tgtin\n\t\t\t\twcpdProductId\n\t\t\t\timageUrl\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery ProductDatabase(\n\t\t$spaceId: ID!\n\t\t$search: String!\n\t\t$includeKnown: Boolean\n\t) {\n\t\tsearchProductDatabase(\n\t\t\tspaceId: $spaceId\n\t\t\tsearch: $search\n\t\t\tincludeKnown: $includeKnown\n\t\t) {\n\t\t\tname\n\t\t\tmanufacturer\n\t\t\tgtin\n\t\t\twcpdProductId\n\t\t\timageUrl\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery ProductDatabase(\n\t\t$spaceId: ID!\n\t\t$search: String!\n\t\t$includeKnown: Boolean\n\t) {\n\t\tsearchProductDatabase(\n\t\t\tspaceId: $spaceId\n\t\t\tsearch: $search\n\t\t\tincludeKnown: $includeKnown\n\t\t) {\n\t\t\tname\n\t\t\tmanufacturer\n\t\t\tgtin\n\t\t\twcpdProductId\n\t\t\timageUrl\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery ProductOpenedDays($spaceId: ID!, $id: ID!) {\n\t\tproduct(spaceId: $spaceId, id: $id) {\n\t\t\tid\n\t\t\topenedLifeDays\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery ProductOpenedDays($spaceId: ID!, $id: ID!) {\n\t\tproduct(spaceId: $spaceId, id: $id) {\n\t\t\tid\n\t\t\topenedLifeDays\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation UpdateProduct(\n\t\t$spaceId: ID!\n\t\t$id: ID!\n\t\t$input: UpdateProductInput!\n\t) {\n\t\tupdateProduct(spaceId: $spaceId, id: $id, input: $input) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation UpdateProduct(\n\t\t$spaceId: ID!\n\t\t$id: ID!\n\t\t$input: UpdateProductInput!\n\t) {\n\t\tupdateProduct(spaceId: $spaceId, id: $id, input: $input) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AddProductCode(\n\t\t$spaceId: ID!\n\t\t$id: ID!\n\t\t$code: String!\n\t\t$unitId: ID\n\t) {\n\t\taddProductCode(\n\t\t\tspaceId: $spaceId\n\t\t\tid: $id\n\t\t\tcode: $code\n\t\t\tunitId: $unitId\n\t\t) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation AddProductCode(\n\t\t$spaceId: ID!\n\t\t$id: ID!\n\t\t$code: String!\n\t\t$unitId: ID\n\t) {\n\t\taddProductCode(\n\t\t\tspaceId: $spaceId\n\t\t\tid: $id\n\t\t\tcode: $code\n\t\t\tunitId: $unitId\n\t\t) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation RemoveProductCode($spaceId: ID!, $id: ID!, $code: String!) {\n\t\tremoveProductCode(spaceId: $spaceId, id: $id, code: $code) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation RemoveProductCode($spaceId: ID!, $id: ID!, $code: String!) {\n\t\tremoveProductCode(spaceId: $spaceId, id: $id, code: $code) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AddProductUnit(\n\t\t$spaceId: ID!\n\t\t$productId: ID!\n\t\t$input: AddProductUnitInput!\n\t) {\n\t\taddProductUnit(\n\t\t\tspaceId: $spaceId\n\t\t\tproductId: $productId\n\t\t\tinput: $input\n\t\t) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation AddProductUnit(\n\t\t$spaceId: ID!\n\t\t$productId: ID!\n\t\t$input: AddProductUnitInput!\n\t) {\n\t\taddProductUnit(\n\t\t\tspaceId: $spaceId\n\t\t\tproductId: $productId\n\t\t\tinput: $input\n\t\t) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation RemoveProductUnit($spaceId: ID!, $productId: ID!, $unitId: ID!) {\n\t\tremoveProductUnit(\n\t\t\tspaceId: $spaceId\n\t\t\tproductId: $productId\n\t\t\tunitId: $unitId\n\t\t) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation RemoveProductUnit($spaceId: ID!, $productId: ID!, $unitId: ID!) {\n\t\tremoveProductUnit(\n\t\t\tspaceId: $spaceId\n\t\t\tproductId: $productId\n\t\t\tunitId: $unitId\n\t\t) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery ProductSetting($spaceId: ID!, $productId: ID!) {\n\t\tproductSetting(spaceId: $spaceId, productId: $productId) {\n\t\t\tproductId\n\t\t\tminQuantity\n\t\t\treorderQuantity\n\t\t\treorderUnitId\n\t\t\tdefaultLocationId\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery ProductSetting($spaceId: ID!, $productId: ID!) {\n\t\tproductSetting(spaceId: $spaceId, productId: $productId) {\n\t\t\tproductId\n\t\t\tminQuantity\n\t\t\treorderQuantity\n\t\t\treorderUnitId\n\t\t\tdefaultLocationId\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation SetProductSetting(\n\t\t$spaceId: ID!\n\t\t$productId: ID!\n\t\t$input: ProductSettingInput!\n\t) {\n\t\tsetProductSetting(\n\t\t\tspaceId: $spaceId\n\t\t\tproductId: $productId\n\t\t\tinput: $input\n\t\t) {\n\t\t\tproductId\n\t\t\tminQuantity\n\t\t\treorderQuantity\n\t\t\treorderUnitId\n\t\t\tdefaultLocationId\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation SetProductSetting(\n\t\t$spaceId: ID!\n\t\t$productId: ID!\n\t\t$input: ProductSettingInput!\n\t) {\n\t\tsetProductSetting(\n\t\t\tspaceId: $spaceId\n\t\t\tproductId: $productId\n\t\t\tinput: $input\n\t\t) {\n\t\t\tproductId\n\t\t\tminQuantity\n\t\t\treorderQuantity\n\t\t\treorderUnitId\n\t\t\tdefaultLocationId\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation SetProductImage($spaceId: ID!, $id: ID!, $fileId: ID!) {\n\t\tsetProductImage(spaceId: $spaceId, id: $id, fileId: $fileId) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation SetProductImage($spaceId: ID!, $id: ID!, $fileId: ID!) {\n\t\tsetProductImage(spaceId: $spaceId, id: $id, fileId: $fileId) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation LinkProduct($spaceId: ID!, $id: ID!, $input: LinkProductInput!) {\n\t\tlinkProductToWcpd(spaceId: $spaceId, id: $id, input: $input) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\twcpdProductId\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation LinkProduct($spaceId: ID!, $id: ID!, $input: LinkProductInput!) {\n\t\tlinkProductToWcpd(spaceId: $spaceId, id: $id, input: $input) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tmanufacturer\n\t\t\tmanufacturerNumber\n\t\t\tshelfLifeDays\n\t\t\topenedLifeDays\n\t\t\tcodes\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t\tcodes\n\t\t\t}\n\t\t\timageUrl\n\t\t\twcpdProductId\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery MergePreview($spaceId: ID!, $keepId: ID!, $dropId: ID!) {\n\t\tmergePreview(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) {\n\t\t\tkeep {\n\t\t\t\tproduct {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tbaseUnit\n\t\t\t\t}\n\t\t\t\tstock\n\t\t\t\tcodes\n\t\t\t\tmovements\n\t\t\t}\n\t\t\tdrop {\n\t\t\t\tproduct {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tbaseUnit\n\t\t\t\t}\n\t\t\t\tstock\n\t\t\t\tcodes\n\t\t\t\tmovements\n\t\t\t}\n\t\t\tresult {\n\t\t\t\tproduct {\n\t\t\t\t\tbaseUnit\n\t\t\t\t}\n\t\t\t\tstock\n\t\t\t\tcodes\n\t\t\t\tmovements\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery MergePreview($spaceId: ID!, $keepId: ID!, $dropId: ID!) {\n\t\tmergePreview(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) {\n\t\t\tkeep {\n\t\t\t\tproduct {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tbaseUnit\n\t\t\t\t}\n\t\t\t\tstock\n\t\t\t\tcodes\n\t\t\t\tmovements\n\t\t\t}\n\t\t\tdrop {\n\t\t\t\tproduct {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tbaseUnit\n\t\t\t\t}\n\t\t\t\tstock\n\t\t\t\tcodes\n\t\t\t\tmovements\n\t\t\t}\n\t\t\tresult {\n\t\t\t\tproduct {\n\t\t\t\t\tbaseUnit\n\t\t\t\t}\n\t\t\t\tstock\n\t\t\t\tcodes\n\t\t\t\tmovements\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation MergeProducts($spaceId: ID!, $keepId: ID!, $dropId: ID!) {\n\t\tmergeProducts(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) {\n\t\t\tid\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation MergeProducts($spaceId: ID!, $keepId: ID!, $dropId: ID!) {\n\t\tmergeProducts(spaceId: $spaceId, keepId: $keepId, dropId: $dropId) {\n\t\t\tid\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation UpdateProducts(\n\t\t$spaceId: ID!\n\t\t$ids: [ID!]!\n\t\t$input: UpdateProductsInput!\n\t) {\n\t\tupdateProducts(spaceId: $spaceId, ids: $ids, input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation UpdateProducts(\n\t\t$spaceId: ID!\n\t\t$ids: [ID!]!\n\t\t$input: UpdateProductsInput!\n\t) {\n\t\tupdateProducts(spaceId: $spaceId, ids: $ids, input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation DeleteProduct($spaceId: ID!, $id: ID!, $revision: Int!) {\n\t\tdeleteProduct(spaceId: $spaceId, id: $id, revision: $revision)\n\t}\n"): (typeof documents)["\n\tmutation DeleteProduct($spaceId: ID!, $id: ID!, $revision: Int!) {\n\t\tdeleteProduct(spaceId: $spaceId, id: $id, revision: $revision)\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery CountSessions($spaceId: ID!) {\n\t\tcountSessions(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tname\n\t\t\tstatus\n\t\t\tstartedAt\n\t\t\tcountedLines\n\t\t\ttotalLines\n\t\t\tcountedBy {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery CountSessions($spaceId: ID!) {\n\t\tcountSessions(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tname\n\t\t\tstatus\n\t\t\tstartedAt\n\t\t\tcountedLines\n\t\t\ttotalLines\n\t\t\tcountedBy {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery CountSession($id: ID!) {\n\t\tcountSession(id: $id) {\n\t\t\tid\n\t\t\tname\n\t\t\tstatus\n\t\t\trevision\n\t\t\tlocationIds\n\t\t\tstartedAt\n\t\t\tsubmittedAt\n\t\t\tclosedAt\n\t\t\tclosedBy {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tcountedBy {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tcountedLines\n\t\t\ttotalLines\n\t\t\tdifferences\n\t\t\tlines {\n\t\t\t\tid\n\t\t\t\tproduct {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tbaseUnit\n\t\t\t\t\tunits {\n\t\t\t\t\t\tid\n\t\t\t\t\t\tname\n\t\t\t\t\t\tfactor\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t\tlocation {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t}\n\t\t\t\texpected\n\t\t\t\tcounted\n\t\t\t\tdifference\n\t\t\t\tcorrection\n\t\t\t\tskipped\n\t\t\t\trows {\n\t\t\t\t\texpiresOn\n\t\t\t\t\topenedOn\n\t\t\t\t\texpected\n\t\t\t\t\tcounted\n\t\t\t\t}\n\t\t\t\tentries {\n\t\t\t\t\tid\n\t\t\t\t\tquantity\n\t\t\t\t\tunitName\n\t\t\t\t\tunitQuantity\n\t\t\t\t\tcountedAt\n\t\t\t\t\tuser {\n\t\t\t\t\t\tid\n\t\t\t\t\t\tname\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery CountSession($id: ID!) {\n\t\tcountSession(id: $id) {\n\t\t\tid\n\t\t\tname\n\t\t\tstatus\n\t\t\trevision\n\t\t\tlocationIds\n\t\t\tstartedAt\n\t\t\tsubmittedAt\n\t\t\tclosedAt\n\t\t\tclosedBy {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tcountedBy {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tcountedLines\n\t\t\ttotalLines\n\t\t\tdifferences\n\t\t\tlines {\n\t\t\t\tid\n\t\t\t\tproduct {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tbaseUnit\n\t\t\t\t\tunits {\n\t\t\t\t\t\tid\n\t\t\t\t\t\tname\n\t\t\t\t\t\tfactor\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t\tlocation {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t}\n\t\t\t\texpected\n\t\t\t\tcounted\n\t\t\t\tdifference\n\t\t\t\tcorrection\n\t\t\t\tskipped\n\t\t\t\trows {\n\t\t\t\t\texpiresOn\n\t\t\t\t\topenedOn\n\t\t\t\t\texpected\n\t\t\t\t\tcounted\n\t\t\t\t}\n\t\t\t\tentries {\n\t\t\t\t\tid\n\t\t\t\t\tquantity\n\t\t\t\t\tunitName\n\t\t\t\t\tunitQuantity\n\t\t\t\t\tcountedAt\n\t\t\t\t\tuser {\n\t\t\t\t\t\tid\n\t\t\t\t\t\tname\n\t\t\t\t\t}\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation StartCount($id: ID!, $spaceId: ID!, $locationIds: [ID!]!) {\n\t\tstartCount(id: $id, spaceId: $spaceId, locationIds: $locationIds) {\n\t\t\tid\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation StartCount($id: ID!, $spaceId: ID!, $locationIds: [ID!]!) {\n\t\tstartCount(id: $id, spaceId: $spaceId, locationIds: $locationIds) {\n\t\t\tid\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation CountLine($input: CountLineInput!) {\n\t\tcountLine(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation CountLine($input: CountLineInput!) {\n\t\tcountLine(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\t\tmutation SubmitCount($id: ID!, $revision: Int!) {\n\t\t\tsubmitCount(id: $id, revision: $revision) {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t"): (typeof documents)["\n\t\tmutation SubmitCount($id: ID!, $revision: Int!) {\n\t\t\tsubmitCount(id: $id, revision: $revision) {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\t\tmutation ReopenCount($id: ID!, $revision: Int!) {\n\t\t\treopenCount(id: $id, revision: $revision) {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t"): (typeof documents)["\n\t\tmutation ReopenCount($id: ID!, $revision: Int!) {\n\t\t\treopenCount(id: $id, revision: $revision) {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\t\tmutation CloseCount($id: ID!, $revision: Int!) {\n\t\t\tcloseCount(id: $id, revision: $revision) {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t"): (typeof documents)["\n\t\tmutation CloseCount($id: ID!, $revision: Int!) {\n\t\t\tcloseCount(id: $id, revision: $revision) {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\t\tmutation CancelCount($id: ID!, $revision: Int!) {\n\t\t\tcancelCount(id: $id, revision: $revision) {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t"): (typeof documents)["\n\t\tmutation CancelCount($id: ID!, $revision: Int!) {\n\t\t\tcancelCount(id: $id, revision: $revision) {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery ImportPreview(\n\t\t$spaceId: ID!\n\t\t$rows: [ImportRowInput!]!\n\t\t$createLocations: Boolean\n\t\t$locationId: ID\n\t\t$numberFormat: ImportNumberFormat\n\t) {\n\t\timportPreview(\n\t\t\tspaceId: $spaceId\n\t\t\trows: $rows\n\t\t\tcreateLocations: $createLocations\n\t\t\tlocationId: $locationId\n\t\t\tnumberFormat: $numberFormat\n\t\t) {\n\t\t\tproductsLeft\n\t\t\trows {\n\t\t\t\tline\n\t\t\t\taction\n\t\t\t\treason\n\t\t\t\tfield\n\t\t\t\tproductName\n\t\t\t\tbaseUnit\n\t\t\t\tlocationPath\n\t\t\t\tnewLocation\n\t\t\t\texpiresOn\n\t\t\t\topenedOn\n\t\t\t\tquantity\n\t\t\t\tstockNow\n\t\t\t\tstockKey\n\t\t\t\totherStock\n\t\t\t\tkept\n\t\t\t\tunchanged\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery ImportPreview(\n\t\t$spaceId: ID!\n\t\t$rows: [ImportRowInput!]!\n\t\t$createLocations: Boolean\n\t\t$locationId: ID\n\t\t$numberFormat: ImportNumberFormat\n\t) {\n\t\timportPreview(\n\t\t\tspaceId: $spaceId\n\t\t\trows: $rows\n\t\t\tcreateLocations: $createLocations\n\t\t\tlocationId: $locationId\n\t\t\tnumberFormat: $numberFormat\n\t\t) {\n\t\t\tproductsLeft\n\t\t\trows {\n\t\t\t\tline\n\t\t\t\taction\n\t\t\t\treason\n\t\t\t\tfield\n\t\t\t\tproductName\n\t\t\t\tbaseUnit\n\t\t\t\tlocationPath\n\t\t\t\tnewLocation\n\t\t\t\texpiresOn\n\t\t\t\topenedOn\n\t\t\t\tquantity\n\t\t\t\tstockNow\n\t\t\t\tstockKey\n\t\t\t\totherStock\n\t\t\t\tkept\n\t\t\t\tunchanged\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation ImportRows($input: ImportRowsInput!) {\n\t\timportRows(input: $input) {\n\t\t\tline\n\t\t\toutcome\n\t\t\treason\n\t\t\tfield\n\t\t\tbooked\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation ImportRows($input: ImportRowsInput!) {\n\t\timportRows(input: $input) {\n\t\t\tline\n\t\t\toutcome\n\t\t\treason\n\t\t\tfield\n\t\t\tbooked\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation Labels(\n\t\t$spaceId: ID!\n\t\t$kind: LabelKind!\n\t\t$ids: [ID!]!\n\t\t$first: Int\n\t) {\n\t\tlabels(spaceId: $spaceId, kind: $kind, ids: $ids, first: $first) {\n\t\t\tid\n\t\t\tname\n\t\t\tdetail\n\t\t\turl\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation Labels(\n\t\t$spaceId: ID!\n\t\t$kind: LabelKind!\n\t\t$ids: [ID!]!\n\t\t$first: Int\n\t) {\n\t\tlabels(spaceId: $spaceId, kind: $kind, ids: $ids, first: $first) {\n\t\t\tid\n\t\t\tname\n\t\t\tdetail\n\t\t\turl\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery LabelProducts($spaceId: ID!, $search: String, $skip: Int) {\n\t\tproducts(spaceId: $spaceId, search: $search, take: 200, skip: $skip) {\n\t\t\tid\n\t\t\tname\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery LabelProducts($spaceId: ID!, $search: String, $skip: Int) {\n\t\tproducts(spaceId: $spaceId, search: $search, take: 200, skip: $skip) {\n\t\t\tid\n\t\t\tname\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery LabelTarget($kind: LabelKind!, $code: String!) {\n\t\tlabelTarget(kind: $kind, code: $code) {\n\t\t\tlocation {\n\t\t\t\tid\n\t\t\t}\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tspaces {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tmode\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery LabelTarget($kind: LabelKind!, $code: String!) {\n\t\tlabelTarget(kind: $kind, code: $code) {\n\t\t\tlocation {\n\t\t\t\tid\n\t\t\t}\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tspaces {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tmode\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery Me {\n\t\tme {\n\t\t\tid\n\t\t\tname\n\t\t\temail\n\t\t\timage\n\t\t\tisInstanceAdmin\n\t\t\ttwoFactorEnabled\n\t\t\tprivateAccess\n\t\t\tlocale\n\t\t\torganizations {\n\t\t\t\trole\n\t\t\t\torganization {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tslug\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery Me {\n\t\tme {\n\t\t\tid\n\t\t\tname\n\t\t\temail\n\t\t\timage\n\t\t\tisInstanceAdmin\n\t\t\ttwoFactorEnabled\n\t\t\tprivateAccess\n\t\t\tlocale\n\t\t\torganizations {\n\t\t\t\trole\n\t\t\t\torganization {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tslug\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery MySettings {\n\t\tmySettings {\n\t\t\texpiryDigest\n\t\t\texpiryDays\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery MySettings {\n\t\tmySettings {\n\t\t\texpiryDigest\n\t\t\texpiryDays\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation UpdateMySettings($input: UpdateMySettingsInput!) {\n\t\tupdateMySettings(input: $input) {\n\t\t\texpiryDigest\n\t\t\texpiryDays\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation UpdateMySettings($input: UpdateMySettingsInput!) {\n\t\tupdateMySettings(input: $input) {\n\t\t\texpiryDigest\n\t\t\texpiryDays\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery ShoppingList($spaceId: ID!, $includeChecked: Boolean) {\n\t\tshoppingList(spaceId: $spaceId, includeChecked: $includeChecked) {\n\t\t\tid\n\t\t\tname\n\t\t\tquantity\n\t\t\tnote\n\t\t\tunit\n\t\t\tsource\n\t\t\tonHand\n\t\t\tminQuantity\n\t\t\tcheckedAt\n\t\t\trevision\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t\tshelfLifeDays\n\t\t\t\tunits {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tfactor\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery ShoppingList($spaceId: ID!, $includeChecked: Boolean) {\n\t\tshoppingList(spaceId: $spaceId, includeChecked: $includeChecked) {\n\t\t\tid\n\t\t\tname\n\t\t\tquantity\n\t\t\tnote\n\t\t\tunit\n\t\t\tsource\n\t\t\tonHand\n\t\t\tminQuantity\n\t\t\tcheckedAt\n\t\t\trevision\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t\tshelfLifeDays\n\t\t\t\tunits {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tfactor\n\t\t\t\t}\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation AddShoppingItem($input: AddShoppingItemInput!) {\n\t\taddShoppingItem(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation AddShoppingItem($input: AddShoppingItemInput!) {\n\t\taddShoppingItem(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation UpdateShoppingItem($id: ID!, $input: UpdateShoppingItemInput!) {\n\t\tupdateShoppingItem(id: $id, input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation UpdateShoppingItem($id: ID!, $input: UpdateShoppingItemInput!) {\n\t\tupdateShoppingItem(id: $id, input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery LowStock($spaceId: ID!) {\n\t\tlowStock(spaceId: $spaceId) {\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t}\n\t\t\tonHand\n\t\t\tminQuantity\n\t\t\tsuggestedQuantity\n\t\t\tsuggestedUnit {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t}\n\t\t\tlocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery LowStock($spaceId: ID!) {\n\t\tlowStock(spaceId: $spaceId) {\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t}\n\t\t\tonHand\n\t\t\tminQuantity\n\t\t\tsuggestedQuantity\n\t\t\tsuggestedUnit {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t}\n\t\t\tlocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation CheckShoppingItem($input: CheckShoppingItemInput!) {\n\t\tcheckShoppingItem(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation CheckShoppingItem($input: CheckShoppingItemInput!) {\n\t\tcheckShoppingItem(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation UncheckShoppingItem($id: ID!) {\n\t\tuncheckShoppingItem(id: $id) {\n\t\t\tid\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation UncheckShoppingItem($id: ID!) {\n\t\tuncheckShoppingItem(id: $id) {\n\t\t\tid\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation RemoveShoppingItem($id: ID!) {\n\t\tremoveShoppingItem(id: $id)\n\t}\n"): (typeof documents)["\n\tmutation RemoveShoppingItem($id: ID!) {\n\t\tremoveShoppingItem(id: $id)\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation ClearCheckedShoppingItems($spaceId: ID!) {\n\t\tclearCheckedShoppingItems(spaceId: $spaceId)\n\t}\n"): (typeof documents)["\n\tmutation ClearCheckedShoppingItems($spaceId: ID!) {\n\t\tclearCheckedShoppingItems(spaceId: $spaceId)\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery Spaces($organizationId: ID) {\n\t\tspaces(organizationId: $organizationId) {\n\t\t\tid\n\t\t\tname\n\t\t\tmode\n\t\t\tmodules\n\t\t\ttimezone\n\t\t\towner {\n\t\t\t\tkind\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tmyRole\n\t\t\treadOnlyReason\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery Spaces($organizationId: ID) {\n\t\tspaces(organizationId: $organizationId) {\n\t\t\tid\n\t\t\tname\n\t\t\tmode\n\t\t\tmodules\n\t\t\ttimezone\n\t\t\towner {\n\t\t\t\tkind\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tmyRole\n\t\t\treadOnlyReason\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery Space($id: ID!) {\n\t\tspace(id: $id) {\n\t\t\tid\n\t\t\tname\n\t\t\tmode\n\t\t\tmodules\n\t\t\tlockedModules\n\t\t\tpausedModules\n\t\t\ttimezone\n\t\t\towner {\n\t\t\t\tkind\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tmyRole\n\t\t\treadOnlyReason\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery Space($id: ID!) {\n\t\tspace(id: $id) {\n\t\t\tid\n\t\t\tname\n\t\t\tmode\n\t\t\tmodules\n\t\t\tlockedModules\n\t\t\tpausedModules\n\t\t\ttimezone\n\t\t\towner {\n\t\t\t\tkind\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tmyRole\n\t\t\treadOnlyReason\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation CreateSpace($input: CreateSpaceInput!) {\n\t\tcreateSpace(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation CreateSpace($input: CreateSpaceInput!) {\n\t\tcreateSpace(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation UpdateSpace($id: ID!, $input: UpdateSpaceInput!) {\n\t\tupdateSpace(id: $id, input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation UpdateSpace($id: ID!, $input: UpdateSpaceInput!) {\n\t\tupdateSpace(id: $id, input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation DeleteSpace($id: ID!) {\n\t\tdeleteSpace(id: $id)\n\t}\n"): (typeof documents)["\n\tmutation DeleteSpace($id: ID!) {\n\t\tdeleteSpace(id: $id)\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery SpaceGrants($spaceId: ID!) {\n\t\tspaceGrants(spaceId: $spaceId) {\n\t\t\tid\n\t\t\trole\n\t\t\tuser {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\temail\n\t\t\t}\n\t\t\tteam {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery SpaceGrants($spaceId: ID!) {\n\t\tspaceGrants(spaceId: $spaceId) {\n\t\t\tid\n\t\t\trole\n\t\t\tuser {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\temail\n\t\t\t}\n\t\t\tteam {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery SpaceInvites($spaceId: ID!) {\n\t\tspaceInvites(spaceId: $spaceId) {\n\t\t\tid\n\t\t\temail\n\t\t\trole\n\t\t\texpiresAt\n\t\t\tlink\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery SpaceInvites($spaceId: ID!) {\n\t\tspaceInvites(spaceId: $spaceId) {\n\t\t\tid\n\t\t\temail\n\t\t\trole\n\t\t\texpiresAt\n\t\t\tlink\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation ShareSpace($spaceId: ID!, $input: ShareSpaceInput!) {\n\t\tshareSpace(spaceId: $spaceId, input: $input) {\n\t\t\tgrant {\n\t\t\t\tid\n\t\t\t}\n\t\t\tinvite {\n\t\t\t\tid\n\t\t\t\tlink\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation ShareSpace($spaceId: ID!, $input: ShareSpaceInput!) {\n\t\tshareSpace(spaceId: $spaceId, input: $input) {\n\t\t\tgrant {\n\t\t\t\tid\n\t\t\t}\n\t\t\tinvite {\n\t\t\t\tid\n\t\t\t\tlink\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation UpdateSpaceGrant($id: ID!, $role: SpaceRole!) {\n\t\tupdateSpaceGrant(id: $id, role: $role) {\n\t\t\tid\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation UpdateSpaceGrant($id: ID!, $role: SpaceRole!) {\n\t\tupdateSpaceGrant(id: $id, role: $role) {\n\t\t\tid\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation RevokeSpaceGrant($id: ID!) {\n\t\trevokeSpaceGrant(id: $id)\n\t}\n"): (typeof documents)["\n\tmutation RevokeSpaceGrant($id: ID!) {\n\t\trevokeSpaceGrant(id: $id)\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation RevokeSpaceInvite($id: ID!) {\n\t\trevokeSpaceInvite(id: $id)\n\t}\n"): (typeof documents)["\n\tmutation RevokeSpaceInvite($id: ID!) {\n\t\trevokeSpaceInvite(id: $id)\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery Locations($spaceId: ID!) {\n\t\tlocations(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tname\n\t\t\ttype\n\t\t\tmovable\n\t\t\timageUrl\n\t\t\trevision\n\t\t\tparent {\n\t\t\t\tid\n\t\t\t}\n\t\t\tpath {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery Locations($spaceId: ID!) {\n\t\tlocations(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tname\n\t\t\ttype\n\t\t\tmovable\n\t\t\timageUrl\n\t\t\trevision\n\t\t\tparent {\n\t\t\t\tid\n\t\t\t}\n\t\t\tpath {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation CreateLocation($input: CreateLocationInput!) {\n\t\tcreateLocation(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation CreateLocation($input: CreateLocationInput!) {\n\t\tcreateLocation(input: $input) {\n\t\t\tid\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation UpdateLocation($id: ID!, $input: UpdateLocationInput!) {\n\t\tupdateLocation(id: $id, input: $input) {\n\t\t\tid\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation UpdateLocation($id: ID!, $input: UpdateLocationInput!) {\n\t\tupdateLocation(id: $id, input: $input) {\n\t\t\tid\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation DeleteLocation($id: ID!, $revision: Int!) {\n\t\tdeleteLocation(id: $id, revision: $revision)\n\t}\n"): (typeof documents)["\n\tmutation DeleteLocation($id: ID!, $revision: Int!) {\n\t\tdeleteLocation(id: $id, revision: $revision)\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation MoveLocation($input: MoveLocationInput!) {\n\t\tmoveLocation(input: $input) {\n\t\t\tid\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation MoveLocation($input: MoveLocationInput!) {\n\t\tmoveLocation(input: $input) {\n\t\t\tid\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation SetLocationImage($id: ID!, $fileId: ID) {\n\t\tsetLocationImage(id: $id, fileId: $fileId) {\n\t\t\tid\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation SetLocationImage($id: ID!, $fileId: ID) {\n\t\tsetLocationImage(id: $id, fileId: $fileId) {\n\t\t\tid\n\t\t\timageUrl\n\t\t\trevision\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery Stock(\n\t\t$spaceId: ID!\n\t\t$locationId: ID\n\t\t$search: String\n\t\t$expiringWithinDays: Int\n\t\t$sort: StockSort\n\t) {\n\t\tstock(\n\t\t\tspaceId: $spaceId\n\t\t\tlocationId: $locationId\n\t\t\tsearch: $search\n\t\t\texpiringWithinDays: $expiringWithinDays\n\t\t\tsort: $sort\n\t\t) {\n\t\t\tid\n\t\t\texpiresOn\n\t\t\topenedOn\n\t\t\tquantity\n\t\t\tneedsReview\n\t\t\tupdatedAt\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tcategory\n\t\t\t\tbaseUnit\n\t\t\t\tshelfLifeDays\n\t\t\t\topenedLifeDays\n\t\t\t\tunits {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tfactor\n\t\t\t\t}\n\t\t\t}\n\t\t\tlocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery Stock(\n\t\t$spaceId: ID!\n\t\t$locationId: ID\n\t\t$search: String\n\t\t$expiringWithinDays: Int\n\t\t$sort: StockSort\n\t) {\n\t\tstock(\n\t\t\tspaceId: $spaceId\n\t\t\tlocationId: $locationId\n\t\t\tsearch: $search\n\t\t\texpiringWithinDays: $expiringWithinDays\n\t\t\tsort: $sort\n\t\t) {\n\t\t\tid\n\t\t\texpiresOn\n\t\t\topenedOn\n\t\t\tquantity\n\t\t\tneedsReview\n\t\t\tupdatedAt\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tcategory\n\t\t\t\tbaseUnit\n\t\t\t\tshelfLifeDays\n\t\t\t\topenedLifeDays\n\t\t\t\tunits {\n\t\t\t\t\tid\n\t\t\t\t\tname\n\t\t\t\t\tfactor\n\t\t\t\t}\n\t\t\t}\n\t\t\tlocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery Products($spaceId: ID!, $search: String) {\n\t\tproducts(spaceId: $spaceId, search: $search) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tshelfLifeDays\n\t\t\timageUrl\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery Products($spaceId: ID!, $search: String) {\n\t\tproducts(spaceId: $spaceId, search: $search) {\n\t\t\tid\n\t\t\tname\n\t\t\tcategory\n\t\t\tbaseUnit\n\t\t\tshelfLifeDays\n\t\t\timageUrl\n\t\t\tunits {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tfactor\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery StockTotals($spaceId: ID!, $search: String) {\n\t\tstockTotals(spaceId: $spaceId, search: $search) {\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t}\n\t\t\tquantity\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery StockTotals($spaceId: ID!, $search: String) {\n\t\tstockTotals(spaceId: $spaceId, search: $search) {\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t}\n\t\t\tquantity\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery ProductByCode($spaceId: ID!, $code: String!) {\n\t\tproductByCode(spaceId: $spaceId, code: $code) {\n\t\t\tid\n\t\t\tname\n\t\t\tbaseUnit\n\t\t\tshelfLifeDays\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery ProductByCode($spaceId: ID!, $code: String!) {\n\t\tproductByCode(spaceId: $spaceId, code: $code) {\n\t\t\tid\n\t\t\tname\n\t\t\tbaseUnit\n\t\t\tshelfLifeDays\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation Book($input: BookingInput!) {\n\t\tbook(input: $input) {\n\t\t\tmovement {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation Book($input: BookingInput!) {\n\t\tbook(input: $input) {\n\t\t\tmovement {\n\t\t\t\tid\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tmutation MoveStock($input: MoveStockInput!) {\n\t\tmoveStock(input: $input) {\n\t\t\tmovements {\n\t\t\t\tid\n\t\t\t}\n\t\t\tskippedStockItemIds\n\t\t}\n\t}\n"): (typeof documents)["\n\tmutation MoveStock($input: MoveStockInput!) {\n\t\tmoveStock(input: $input) {\n\t\t\tmovements {\n\t\t\t\tid\n\t\t\t}\n\t\t\tskippedStockItemIds\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery Movements(\n\t\t$spaceId: ID!\n\t\t$productId: ID\n\t\t$locationId: ID\n\t\t$userId: ID\n\t) {\n\t\tmovements(\n\t\t\tspaceId: $spaceId\n\t\t\tproductId: $productId\n\t\t\tlocationId: $locationId\n\t\t\tuserId: $userId\n\t\t) {\n\t\t\tid\n\t\t\ttype\n\t\t\tquantity\n\t\t\tunitName\n\t\t\tunitQuantity\n\t\t\texpiresOn\n\t\t\tnote\n\t\t\tuserId\n\t\t\tuser {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\toccurredAt\n\t\t\tcountSessionId\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t}\n\t\t\tfromLocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\ttoLocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tmovedLocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery Movements(\n\t\t$spaceId: ID!\n\t\t$productId: ID\n\t\t$locationId: ID\n\t\t$userId: ID\n\t) {\n\t\tmovements(\n\t\t\tspaceId: $spaceId\n\t\t\tproductId: $productId\n\t\t\tlocationId: $locationId\n\t\t\tuserId: $userId\n\t\t) {\n\t\t\tid\n\t\t\ttype\n\t\t\tquantity\n\t\t\tunitName\n\t\t\tunitQuantity\n\t\t\texpiresOn\n\t\t\tnote\n\t\t\tuserId\n\t\t\tuser {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\toccurredAt\n\t\t\tcountSessionId\n\t\t\tproduct {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t\tbaseUnit\n\t\t\t}\n\t\t\tfromLocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\ttoLocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t\tmovedLocation {\n\t\t\t\tid\n\t\t\t\tname\n\t\t\t}\n\t\t}\n\t}\n"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(source: "\n\tquery MovementUsers($spaceId: ID!) {\n\t\tmovementUsers(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tname\n\t\t}\n\t}\n"): (typeof documents)["\n\tquery MovementUsers($spaceId: ID!) {\n\t\tmovementUsers(spaceId: $spaceId) {\n\t\t\tid\n\t\t\tname\n\t\t}\n\t}\n"];

export function graphql(source: string) {
  return (documents as any)[source] ?? {};
}

export type DocumentType<TDocumentNode extends DocumentNode<any, any>> = TDocumentNode extends DocumentNode<  infer TType,  any>  ? TType  : never;