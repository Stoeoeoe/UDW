-- Pastes a PNG into a layer of the open sprite at a pixel position, refusing to cover any drawn pixel, and saves.
-- aseprite -b <sheet.aseprite> --script-param art=<png> --script-param x=<px> --script-param y=<px>
--   [--script-param layer=<name>] --script paste-art.lua
local sprite = app.activeSprite
local params = app.params
local layer
for _, candidate in ipairs(sprite.layers) do
  if (params.layer and candidate.name == params.layer) or (not params.layer and candidate.isVisible) then layer = candidate end
end
assert(layer, "No such layer")
local cel = layer:cel(1)
local art = Image{ fromFile = params.art }
local x = tonumber(params.x) - cel.position.x
local y = tonumber(params.y) - cel.position.y
assert(x >= 0 and y >= 0 and x + art.width <= cel.image.width and y + art.height <= cel.image.height, "Outside the layer")
for py = 0, art.height - 1 do
  for px = 0, art.width - 1 do
    assert(app.pixelColor.rgbaA(cel.image:getPixel(x + px, y + py)) == 0, "The target area is not empty")
  end
end
for py = 0, art.height - 1 do
  for px = 0, art.width - 1 do
    local pixel = art:getPixel(px, py)
    if app.pixelColor.rgbaA(pixel) > 0 then cel.image:drawPixel(x + px, y + py, pixel) end
  end
end
sprite:saveAs(sprite.filename)
print("Pasted into " .. layer.name)
