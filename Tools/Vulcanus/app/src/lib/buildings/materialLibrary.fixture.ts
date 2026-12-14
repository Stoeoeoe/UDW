import { buildingMaterialSchema } from './buildingMaterial';

const files = import.meta.glob('../../../../../../Assets/Vulcan/0204project/materials/*.material.json', {
  eager: true,
  import: 'default',
});

/** The project's material library, as the kit tests lay it. */
export const libraryMaterials = Object.values(files).map((material) => buildingMaterialSchema.parse(material));
